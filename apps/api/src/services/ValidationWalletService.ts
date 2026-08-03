import { ValidationWallet, IValidationWallet } from '../models/ValidationWallet';
import { logger } from '../config/logger';

/**
 * Billing for "Validate Full" deep scans, denominated in dollars.
 *
 * Pricing model (fixed markup):
 *   - MARKUP = 2 → the user sees twice the real provider figures.
 *   - A top-up of $paid funds `paid / MARKUP` of REAL OpenRouter budget.
 *   - Displayed balance = realBudgetUsd * MARKUP.
 *   - Each scan deducts the REAL OpenRouter spend from realBudgetUsd; the user
 *     sees it drop by `realSpend * MARKUP`.
 *   - Result: pay $8 → $4 real budget → shows $8 → runs to $0 when $4 of real
 *     AI is used. Margin = 50%.
 *
 * Balances are exposed only as display dollars (already multiplied). The stored
 * numbers are the true provider USD, never the doubled figure.
 */
export class ValidationWalletService {
  /** Display-to-real multiplier (the markup). 2 = 50% margin. */
  static readonly MARKUP = 2;
  /** Max a single top-up may charge, in display dollars. */
  static readonly MAX_TOPUP_DISPLAY_USD = 8;

  private static round(n: number): number {
    return Math.max(0, Math.round(n * 1e6) / 1e6);
  }

  static toDisplayUsd(realUsd: number): number {
    return Math.round(realUsd * this.MARKUP * 100) / 100;
  }

  private static async ensure(userId: string): Promise<IValidationWallet> {
    return (
      (await ValidationWallet.findOne({ userId })) ??
      (await ValidationWallet.create({ userId, realBudgetUsd: 0, totalPaidUsd: 0, totalRealSpentUsd: 0 }))
    );
  }

  /** Balance the user sees: display dollars remaining + lifetime figures. */
  static async balance(userId: string): Promise<{
    displayBalanceUsd: number;
    displaySpentUsd: number;
    totalPaidUsd: number;
    hasBalance: boolean;
  }> {
    const w = await this.ensure(userId);
    return {
      displayBalanceUsd: this.toDisplayUsd(w.realBudgetUsd),
      displaySpentUsd: this.toDisplayUsd(w.totalRealSpentUsd),
      totalPaidUsd: Math.round(w.totalPaidUsd * 100) / 100,
      hasBalance: w.realBudgetUsd > 0
    };
  }

  /**
   * Credit a confirmed payment. `paidDisplayUsd` is what the user actually paid
   * (and what they saw as the top-up amount). It funds paidDisplayUsd / MARKUP
   * of real provider budget.
   */
  static async topUp(userId: string, paidDisplayUsd: number): Promise<{ displayBalanceUsd: number }> {
    const paid = this.round(Number(paidDisplayUsd) || 0);
    if (paid <= 0) return this.balance(userId).then((b) => ({ displayBalanceUsd: b.displayBalanceUsd }));
    const realCredit = paid / this.MARKUP;
    const w = await ValidationWallet.findOneAndUpdate(
      { userId },
      { $inc: { realBudgetUsd: realCredit, totalPaidUsd: paid } },
      { new: true, upsert: true }
    );
    logger.info(`[ValidationWallet] top-up user=${userId} paid=$${paid} realCredit=$${realCredit} newRealBudget=$${w.realBudgetUsd}`);
    return { displayBalanceUsd: this.toDisplayUsd(w.realBudgetUsd) };
  }

  /**
   * Deduct the REAL OpenRouter dollars a scan just spent. Floors at zero.
   * Returns the new display balance and whether the wallet is now exhausted.
   */
  static async deductRealSpend(userId: string, realUsd: number): Promise<{
    displayBalanceUsd: number;
    realRemainingUsd: number;
    exhausted: boolean;
  }> {
    const spend = this.round(Number(realUsd) || 0);
    if (spend <= 0) {
      const b = await this.balance(userId);
      return { displayBalanceUsd: b.displayBalanceUsd, realRemainingUsd: 0, exhausted: !b.hasBalance };
    }
    const w = await ValidationWallet.findOneAndUpdate(
      { userId },
      { $inc: { realBudgetUsd: -spend, totalRealSpentUsd: spend } },
      { new: true, upsert: true }
    );
    if (w.realBudgetUsd < 0) {
      // Overshoot on the last request — clamp to zero, keep the true spend record.
      w.realBudgetUsd = 0;
      await w.save();
    }
    logger.info(`[ValidationWallet] deduct user=${userId} realSpend=$${spend} realRemaining=$${w.realBudgetUsd}`);
    return {
      displayBalanceUsd: this.toDisplayUsd(w.realBudgetUsd),
      realRemainingUsd: w.realBudgetUsd,
      exhausted: w.realBudgetUsd <= 0
    };
  }
}
