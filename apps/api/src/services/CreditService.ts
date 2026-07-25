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

  /**
   * OpenRouter pricing — USD per 1,000,000 tokens (input, output), from
   * openrouter.ai/models. Costs are computed from REAL provider token counts,
   * not a flat rate. Keyed by model id; falls back to the platform default
   * (claude-3.5-sonnet) for unknown models.
   */
  static readonly OPENROUTER_PRICING: Record<string, { input: number; output: number }> = {
    'anthropic/claude-3.5-sonnet': { input: 3, output: 15 },
    'anthropic/claude-3-5-sonnet': { input: 3, output: 15 },
    'claude-3-5-sonnet-latest': { input: 3, output: 15 },
    'anthropic/claude-3-opus': { input: 15, output: 75 },
    'anthropic/claude-3-haiku': { input: 0.25, output: 1.25 },
    'openai/gpt-4o': { input: 2.5, output: 10 },
    'openai/gpt-4o-mini': { input: 0.15, output: 0.6 },
    'openai/gpt-4-turbo': { input: 10, output: 30 },
    'default': { input: 3, output: 15 },
  };

  /** USD cost for a request, from real input/output token counts at OpenRouter rates. */
  static priceUsd(inputTokens: number, outputTokens: number, model?: string): number {
    const key = (model || 'default').toLowerCase();
    const rate = CreditService.OPENROUTER_PRICING[key] || CreditService.OPENROUTER_PRICING['default'];
    const inCost = (Math.max(0, inputTokens) / 1_000_000) * rate.input;
    const outCost = (Math.max(0, outputTokens) / 1_000_000) * rate.output;
    return inCost + outCost;
  }

  /** Convert raw token count to display credits (floor so balance never goes up). */
  static tokensToCredits(tokens: number): number {
    return Math.floor(tokens / CreditService.TOKENS_PER_CREDIT);
  }

  /**
   * Aggregate lifetime token usage + OpenRouter cost across ALL users, for the
   * admin dashboard grand totals.
   */
  static async getGlobalTokenTotals(): Promise<{ totalInputTokens: number; totalOutputTokens: number; totalTokens: number; totalPriceUsd: number }> {
    const [agg] = await Credit.aggregate([
      {
        $group: {
          _id: null,
          totalInputTokens: { $sum: { $ifNull: ['$totalInputTokens', 0] } },
          totalOutputTokens: { $sum: { $ifNull: ['$totalOutputTokens', 0] } },
        },
      },
    ]);
    const totalInputTokens = agg?.totalInputTokens ?? 0;
    const totalOutputTokens = agg?.totalOutputTokens ?? 0;
    return {
      totalInputTokens,
      totalOutputTokens,
      totalTokens: totalInputTokens + totalOutputTokens,
      totalPriceUsd: CreditService.priceUsd(totalInputTokens, totalOutputTokens),
    };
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
   * if the new allotment is higher. Resets only the monthly counter.
   *
   * NOTE: totalUsed is intentionally NOT reset — it is a cumulative lifetime counter
   * used for billing history. Resetting it on plan change destroys the audit trail (DI-P0-03).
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
          monthAnchor: new Date()
          // totalUsed intentionally omitted — never reset; it accumulates lifetime usage.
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

    const now = new Date();
    // First day of the current month at 00:00:00 UTC — used as the boundary.
    const startOfMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

    // ATOMIC month-boundary reset (L-04).
    // Previous code: findOne + separate findOneAndUpdate = TOCTOU — two concurrent requests
    // could both read an old monthAnchor and both win the reset, counting as only 1 usage.
    // Fix: embed the boundary check inside the findOneAndUpdate filter so only ONE request
    // wins the atomic reset; all others fall through to the normal increment path.
    const monthReset = await Credit.findOneAndUpdate(
      {
        userId,
        $or: [
          { monthAnchor: null },
          { monthAnchor: { $exists: false } },
          { monthAnchor: { $lt: startOfMonth } }
        ]
      },
      { $set: { validationsThisMonth: 1, monthAnchor: now } },
      { new: true }
    );

    if (monthReset) {
      // This request won the boundary race and has been counted as usage #1.
      return { allowed: true, count: 1, limit: limits.validationsPerMonth };
    }

    // Same month — atomically increment if under limit.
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
        reason: `Monthly validation quota exceeded (${fresh?.validationsThisMonth ?? '?'}/${limits.validationsPerMonth}). Upgrade your plan to continue.`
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
          totalUsed: cost,
          totalInputTokens: inputTokens,
          totalOutputTokens: outputTokens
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
            totalUsed: cost,
            totalInputTokens: inputTokens,
            totalOutputTokens: outputTokens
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
   * Deduct exact token count reported by the AI API after a completed call.
   * Stores raw tokens — display layer divides by TOKENS_PER_CREDIT (2000).
   * Floor display creates a natural "bank": use 2.7 credits → shows −3, the 0.3 carried forward.
   */
  static async deductActual(userId: string, inputTokens: number, outputTokens: number = 0): Promise<void> {
    const inTok = Math.max(0, Math.floor(Number(inputTokens) || 0));
    const outTok = Math.max(0, Math.floor(Number(outputTokens) || 0));
    const total = inTok + outTok;
    if (total <= 0) return;

    // Track the real input/output split alongside the total, for admin per-user
    // reporting and OpenRouter cost calculation.
    // Floor guard: only deduct if balance won't go negative (DI-P0-02).
    const result = await Credit.findOneAndUpdate(
      { userId, creditBalance: { $gte: total } },
      { $inc: { creditBalance: -total, totalUsed: total, totalInputTokens: inTok, totalOutputTokens: outTok } },
      { new: true }
    );

    if (!result) {
      // Balance was insufficient — zero it out and still record the usage.
      await Credit.findOneAndUpdate(
        { userId },
        { $set: { creditBalance: 0 }, $inc: { totalUsed: total, totalInputTokens: inTok, totalOutputTokens: outTok } }
      );
    }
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
   * Calculate cost for a request
   */
  static calculateCost(inputTokens: number, outputTokens: number): number {
    return inputTokens + outputTokens;
  }
}
