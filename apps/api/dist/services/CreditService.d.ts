import { ICredit, PlanType } from '../models/Credit';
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
export declare class CreditService {
    static readonly TOKENS_PER_CREDIT = 2000;
    /** Convert raw token count to display credits (floor so balance never goes up). */
    static tokensToCredits(tokens: number): number;
    private static getUserPlan;
    private static initialCreditsFor;
    /**
     * Initialize credits for a new user. If a record already exists, the existing
     * planType and balance are preserved (idempotent on retries).
     */
    static initializeUser(userId: string, plan?: PlanType): Promise<ICredit>;
    /**
     * Set the user's plan and top up their balance to the new plan's initial allotment
     * if the new allotment is higher. Resets the monthly validation counter.
     */
    static setPlan(userId: string, plan: PlanType): Promise<ICredit | null>;
    /**
     * Atomically check and consume one validation against the monthly quota for the user's plan.
     * Returns allowed=false if the quota is exhausted. Resets automatically at month boundaries.
     * Plans with validationsPerMonth=-1 (Enterprise) skip the check entirely.
     */
    static checkAndConsumeQuota(userId: string, plan: PlanType): Promise<QuotaCheckResult>;
    /**
     * Refund a previously-consumed quota slot (for failed validations)
     */
    static refundQuotaSlot(userId: string): Promise<void>;
    /**
     * Check if user has sufficient credits for a request
     * SECURITY NOTE: This is INTERNAL-ONLY. External code should use reserveAndDeduct for atomic operations.
     * @internal
     */
    private static _checkCreditsInternal;
    /**
     * @deprecated Use reserveAndDeduct for atomic credit operations. This method is for read-only checks only.
     */
    static checkCredits(userId: string, estimatedInputTokens: number, estimatedOutputTokens: number): Promise<CreditCheckResult>;
    /**
     * Atomically check and reserve/deduct credits to prevent race conditions (TOCTOU fix)
     * CRITICAL FIX #2: Atomic initialization + deduction prevents double-spend race
     * Returns success only if credits were actually deducted
     */
    static reserveAndDeduct(userId: string, inputTokens: number, outputTokens: number): Promise<{
        success: boolean;
        newBalance: number;
        deducted: number;
        reason?: string;
    }>;
    /**
     * Deduct credits after successful AI call
     */
    static deductCredits(userId: string, inputTokens: number, outputTokens: number): Promise<{
        success: boolean;
        newBalance: number;
        deducted: number;
    }>;
    /**
     * Deduct exact token count reported by the AI API after a completed call.
     * Stores raw tokens — display layer divides by TOKENS_PER_CREDIT (2000).
     * Floor display creates a natural "bank": use 2.7 credits → shows −3, the 0.3 carried forward.
     */
    static deductActual(userId: string, tokensUsed: number): Promise<void>;
    /**
     * Check if user has any credits remaining (balance-only, no deduction).
     */
    static hasCredits(userId: string): Promise<{
        allowed: boolean;
        balance: number;
    }>;
    /**
     * Get user credit info
     */
    static getCreditInfo(userId: string): Promise<ICredit | null>;
    /**
     * Add credits (for purchases or admin adjustments)
     */
    static addCredits(userId: string, amount: number): Promise<ICredit | null>;
    /**
     * Upgrade user to Pro plan (legacy convenience wrapper around setPlan)
     */
    static upgradeToPro(userId: string): Promise<ICredit | null>;
    /**
     * Calculate cost for a request
     */
    static calculateCost(inputTokens: number, outputTokens: number): number;
}
//# sourceMappingURL=CreditService.d.ts.map