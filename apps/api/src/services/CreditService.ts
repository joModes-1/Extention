import { Credit, ICredit, PlanType } from '../models/Credit';
import { UserPlan } from '@ai-validator/shared/types';
import { getPlanLimits } from '../config/plans';
import { User } from '../models/User';

export interface CreditCheckResult {
  allowed: boolean;
  balance: number;
  reason?: string;
}

export interface QuotaCheckResult {
  allowed: boolean;
  count: number;
  limit: number;
  reason?: string;
}

export interface UsageLog {
  userId: string;
  requestType: string;
  inputTokens: number;
  outputTokens: number;
  creditsDeducted: number;
  timestamp: Date;
}

export class CreditService {
  static readonly TOKENS_PER_CREDIT = 2000;

  /** Convert raw token count to display credits (floor so balance never goes up). */
  static tokensToCredits(tokens: number): number {
    return Math.floor(tokens / CreditService.TOKENS_PER_CREDIT);
  }

  private static async getUserPlan(userId: string): Promise<PlanType> {
    try {
      const user = await User.findById(userId).select('plan').lean();
      return (user?.plan as PlanType) ?? UserPlan.FREE;
    } catch {
      return UserPlan.FREE;
    }
  }

  private static initialCreditsFor(plan: PlanType): number {
    const limit = getPlanLimits(plan).initialCredits;
    return limit === -1 ? Number.MAX_SAFE_INTEGER : limit;
  }

  /**
   * Initialize credits for a new user. If a record already exists, the existing
   * planType and balance are preserved (idempotent on retries).
   */
  static async initializeUser(userId: string, plan: PlanType = UserPlan.FREE): Promise<ICredit> {
    try {
      const credit = await Credit.findOneAndUpdate(
        { userId },
        {
          $setOnInsert: {
            userId,
            creditBalance: this.initialCreditsFor(plan),
            planType: plan,
            totalUsed: 0,
            validationsThisMonth: 0,
            monthAnchor: new Date()
          }
        },
        { upsert: true, new: true }
      );
      return credit;
    } catch (error) {
      console.error('[CreditService] initializeUser failed:', error);
      throw new Error(`Failed to initialize user credits: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Set the user's plan and top up their balance to the new plan's initial allotment
   * if the new allotment is higher. Resets the monthly validation counter.
   */
  static async setPlan(userId: string, plan: PlanType): Promise<ICredit | null> {
    const newAllotment = this.initialCreditsFor(plan);
    const existing = await Credit.findOne({ userId });
    const currentBalance = existing?.creditBalance ?? 0;
    const targetBalance = Math.max(currentBalance, newAllotment);

    return Credit.findOneAndUpdate(
      { userId },
      {
        $set: {
          planType: plan,
          creditBalance: targetBalance,
          validationsThisMonth: 0,
          totalUsed: 0,
          monthAnchor: new Date()
        }
      },
      { new: true, upsert: true }
    );
  }

  /**
   * Atomically check and consume one validation against the monthly quota for the user's plan.
   * Returns allowed=false if the quota is exhausted. Resets automatically at month boundaries.
   * Plans with validationsPerMonth=-1 (Enterprise) skip the check entirely.
   */
  static async checkAndConsumeQuota(userId: string, plan: PlanType): Promise<QuotaCheckResult> {
    const limits = getPlanLimits(plan);

    if (limits.validationsPerMonth === -1) {
      return { allowed: true, count: 0, limit: -1 };
    }

    if (!await Credit.exists({ userId })) {
      await this.initializeUser(userId, plan);
    }

    const credit = await Credit.findOne({ userId });
    if (!credit) {
      return { allowed: false, count: 0, limit: limits.validationsPerMonth, reason: 'Failed to initialize credit record.' };
    }

    const now = new Date();
    const anchor: Date | undefined = credit.monthAnchor || (credit as any).createdAt;
    const sameMonth = !!anchor &&
      anchor.getFullYear() === now.getFullYear() &&
      anchor.getMonth() === now.getMonth();

    if (!sameMonth) {
      const reset = await Credit.findOneAndUpdate(
        { userId },
        { $set: { validationsThisMonth: 1, monthAnchor: now } },
        { new: true }
      );
      return {
        allowed: true,
        count: reset?.validationsThisMonth ?? 1,
        limit: limits.validationsPerMonth
      };
    }

    if (credit.validationsThisMonth >= limits.validationsPerMonth) {
      return {
        allowed: false,
        count: credit.validationsThisMonth,
        limit: limits.validationsPerMonth,
        reason: `Monthly validation quota exceeded (${credit.validationsThisMonth}/${limits.validationsPerMonth}). Upgrade your plan to continue.`
      };
    }

    const updated = await Credit.findOneAndUpdate(
      { userId, validationsThisMonth: { $lt: limits.validationsPerMonth } },
      { $inc: { validationsThisMonth: 1 } },
      { new: true }
    );

    if (!updated) {
      const fresh = await Credit.findOne({ userId });
      return {
        allowed: false,
        count: fresh?.validationsThisMonth ?? limits.validationsPerMonth,
        limit: limits.validationsPerMonth,
        reason: `Monthly validation quota exceeded. Upgrade your plan to continue.`
      };
    }

    return {
      allowed: true,
      count: updated.validationsThisMonth,
      limit: limits.validationsPerMonth
    };
  }

  /**
   * Refund a previously-consumed quota slot (for failed validations)
   */
  static async refundQuotaSlot(userId: string): Promise<void> {
    await Credit.findOneAndUpdate(
      { userId, validationsThisMonth: { $gt: 0 } },
      { $inc: { validationsThisMonth: -1 } }
    );
  }

  /**
   * Check if user has sufficient credits for a request
   * SECURITY NOTE: This is INTERNAL-ONLY. External code should use reserveAndDeduct for atomic operations.
   * @internal
   */
  private static async _checkCreditsInternal(
    userId: string,
    estimatedInputTokens: number,
    estimatedOutputTokens: number,
    maxRetries: number = 1
  ): Promise<CreditCheckResult> {
    const estimatedCost = estimatedInputTokens + estimatedOutputTokens;
    
    let credit = await Credit.findOne({ userId });

    if (!credit) {
      const userPlan = await this.getUserPlan(userId);
      const initialized = await this.initializeUser(userId, userPlan);
      if (initialized.creditBalance < estimatedCost) {
        return {
          allowed: false,
          balance: initialized.creditBalance,
          reason: `Insufficient credits. Need ${estimatedCost}, have ${initialized.creditBalance}. Upgrade to Pro or purchase more credits.`
        };
      }
      return {
        allowed: true,
        balance: initialized.creditBalance
      };
    }

    if (credit.creditBalance < estimatedCost) {
      return {
        allowed: false,
        balance: credit.creditBalance,
        reason: `Insufficient credits. Need ${estimatedCost}, have ${credit.creditBalance}. Upgrade to Pro or purchase more credits.`
      };
    }

    return {
      allowed: true,
      balance: credit.creditBalance
    };
  }

  /**
   * @deprecated Use reserveAndDeduct for atomic credit operations. This method is for read-only checks only.
   */
  static async checkCredits(
    userId: string,
    estimatedInputTokens: number,
    estimatedOutputTokens: number
  ): Promise<CreditCheckResult> {
    return this._checkCreditsInternal(userId, estimatedInputTokens, estimatedOutputTokens);
  }

  /**
   * Atomically check and reserve/deduct credits to prevent race conditions (TOCTOU fix)
   * CRITICAL FIX #2: Atomic initialization + deduction prevents double-spend race
   * Returns success only if credits were actually deducted
   */
  static async reserveAndDeduct(
    userId: string,
    inputTokens: number,
    outputTokens: number
  ): Promise<{ success: boolean; newBalance: number; deducted: number; reason?: string }> {
    const cost = inputTokens + outputTokens;

    // Atomic operation: check balance >= cost AND deduct in one operation
    let credit = await Credit.findOneAndUpdate(
      { userId, creditBalance: { $gte: cost } },
      { 
        $inc: { 
          creditBalance: -cost,
          totalUsed: cost
        }
      },
      { new: true }
    );

    if (!credit) {
      // Check if user exists - if not, atomically initialize with deduction attempt
      const userExists = await Credit.exists({ userId });
      
      if (!userExists) {
        // CRITICAL FIX #2: Atomic initialization with conditional deduction
        const userPlan = await this.getUserPlan(userId);
        const initBalance = this.initialCreditsFor(userPlan);

        if (initBalance < cost) {
          try {
            await Credit.create({
              userId,
              creditBalance: initBalance,
              planType: userPlan,
              totalUsed: 0
            });
          } catch (err: any) {
            if (err.code === 11000 || err.message?.includes('duplicate') || err.codeName === 'DuplicateKey') {
              console.log('Race condition in user creation, continuing...');
            } else {
              console.error('Database error creating user:', err);
              throw new Error(`Failed to create user: ${err.message}`);
            }
          }

          return {
            success: false,
            newBalance: initBalance,
            deducted: 0,
            reason: `Insufficient credits. Need ${cost}, have ${initBalance}.`
          };
        }

        // Try to atomically create and deduct in one operation
        try {
          credit = await Credit.create({
            userId,
            creditBalance: initBalance - cost,
            planType: userPlan,
            totalUsed: cost
          });
          
          return {
            success: true,
            newBalance: credit.creditBalance,
            deducted: cost
          };
        } catch (err: any) {
          // Race condition: another request created the user first
          // Now try normal atomic deduction
          credit = await Credit.findOneAndUpdate(
            { userId, creditBalance: { $gte: cost } },
            { 
              $inc: { 
                creditBalance: -cost,
                totalUsed: cost
              }
            },
            { new: true }
          );
          
          if (credit) {
            return {
              success: true,
              newBalance: credit.creditBalance,
              deducted: cost
            };
          }
          
          // User exists but insufficient credits
          const userCredit = await Credit.findOne({ userId });
          return { 
            success: false, 
            newBalance: userCredit?.creditBalance ?? initBalance, 
            deducted: 0,
            reason: `Insufficient credits. Need ${cost}, have ${userCredit?.creditBalance ?? 0}.`
          };
        }
      }
      
      // User exists but insufficient credits
      const userCredit = await Credit.findOne({ userId });
      return { 
        success: false, 
        newBalance: userCredit?.creditBalance ?? 0, 
        deducted: 0,
        reason: `Insufficient credits. Need ${cost}, have ${userCredit?.creditBalance ?? 0}.`
      };
    }

    return {
      success: true,
      newBalance: credit.creditBalance,
      deducted: cost
    };
  }

  /**
   * Deduct credits after successful AI call
   */
  static async deductCredits(
    userId: string,
    inputTokens: number,
    outputTokens: number
  ): Promise<{ success: boolean; newBalance: number; deducted: number }> {
    const cost = inputTokens + outputTokens;

    const credit = await Credit.findOneAndUpdate(
      { userId, creditBalance: { $gte: cost } },
      { 
        $inc: { 
          creditBalance: -cost,
          totalUsed: cost
        }
      },
      { new: true }
    );

    if (!credit) {
      // Fix #4: Return actual balance instead of 0
      const userCredit = await Credit.findOne({ userId });
      return { 
        success: false, 
        newBalance: userCredit?.creditBalance ?? 0, 
        deducted: 0 
      };
    }

    return {
      success: true,
      newBalance: credit.creditBalance,
      deducted: cost
    };
  }

  /**
   * Deduct exact token count reported by the AI API after a completed call.
   * Stores raw tokens — display layer divides by TOKENS_PER_CREDIT (2000).
   * Floor display creates a natural "bank": use 2.7 credits → shows −3, the 0.3 carried forward.
   */
  static async deductActual(userId: string, tokensUsed: number): Promise<void> {
    if (!tokensUsed || tokensUsed <= 0) return;
    await Credit.findOneAndUpdate(
      { userId },
      { $inc: { creditBalance: -tokensUsed, totalUsed: tokensUsed } }
    );
  }

  /**
   * Check if user has any credits remaining (balance-only, no deduction).
   */
  static async hasCredits(userId: string): Promise<{ allowed: boolean; balance: number }> {
    const credit = await Credit.findOne({ userId }) ?? await this.initializeUser(userId, await this.getUserPlan(userId));
    const balance = credit?.creditBalance ?? 0;
    return { allowed: balance > 0, balance };
  }

  /**
   * Get user credit info
   */
  static async getCreditInfo(userId: string): Promise<ICredit | null> {
    return await Credit.findOne({ userId });
  }

  /**
   * Add credits (for purchases or admin adjustments)
   */
  static async addCredits(userId: string, amount: number): Promise<ICredit | null> {
    return await Credit.findOneAndUpdate(
      { userId },
      { $inc: { creditBalance: amount } },
      { new: true, upsert: true }
    );
  }

  /**
   * Upgrade user to Pro plan (legacy convenience wrapper around setPlan)
   */
  static async upgradeToPro(userId: string): Promise<ICredit | null> {
    return this.setPlan(userId, UserPlan.PRO);
  }

  /**
   * Calculate cost for a request
   */
  static calculateCost(inputTokens: number, outputTokens: number): number {
    return inputTokens + outputTokens;
  }
}
