"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CreditService = void 0;
const Credit_1 = require("../models/Credit");
const types_1 = require("@ai-validator/shared/types");
const plans_1 = require("../config/plans");
const User_1 = require("../models/User");
class CreditService {
    static TOKENS_PER_CREDIT = 2000;
    /** Convert raw token count to display credits (floor so balance never goes up). */
    static tokensToCredits(tokens) {
        return Math.floor(tokens / CreditService.TOKENS_PER_CREDIT);
    }
    static async getUserPlan(userId) {
        try {
            const user = await User_1.User.findById(userId).select('plan').lean();
            return user?.plan ?? types_1.UserPlan.FREE;
        }
        catch {
            return types_1.UserPlan.FREE;
        }
    }
    static initialCreditsFor(plan) {
        const limit = (0, plans_1.getPlanLimits)(plan).initialCredits;
        return limit === -1 ? Number.MAX_SAFE_INTEGER : limit;
    }
    /**
     * Initialize credits for a new user. If a record already exists, the existing
     * planType and balance are preserved (idempotent on retries).
     */
    static async initializeUser(userId, plan = types_1.UserPlan.FREE) {
        try {
            const credit = await Credit_1.Credit.findOneAndUpdate({ userId }, {
                $setOnInsert: {
                    userId,
                    creditBalance: this.initialCreditsFor(plan),
                    planType: plan,
                    totalUsed: 0,
                    validationsThisMonth: 0,
                    monthAnchor: new Date()
                }
            }, { upsert: true, new: true });
            return credit;
        }
        catch (error) {
            console.error('[CreditService] initializeUser failed:', error);
            throw new Error(`Failed to initialize user credits: ${error instanceof Error ? error.message : 'Unknown error'}`);
        }
    }
    /**
     * Set the user's plan and top up their balance to the new plan's initial allotment
     * if the new allotment is higher. Resets the monthly validation counter.
     */
    static async setPlan(userId, plan) {
        const newAllotment = this.initialCreditsFor(plan);
        const existing = await Credit_1.Credit.findOne({ userId });
        const currentBalance = existing?.creditBalance ?? 0;
        const targetBalance = Math.max(currentBalance, newAllotment);
        return Credit_1.Credit.findOneAndUpdate({ userId }, {
            $set: {
                planType: plan,
                creditBalance: targetBalance,
                validationsThisMonth: 0,
                totalUsed: 0,
                monthAnchor: new Date()
            }
        }, { new: true, upsert: true });
    }
    /**
     * Atomically check and consume one validation against the monthly quota for the user's plan.
     * Returns allowed=false if the quota is exhausted. Resets automatically at month boundaries.
     * Plans with validationsPerMonth=-1 (Enterprise) skip the check entirely.
     */
    static async checkAndConsumeQuota(userId, plan) {
        const limits = (0, plans_1.getPlanLimits)(plan);
        if (limits.validationsPerMonth === -1) {
            return { allowed: true, count: 0, limit: -1 };
        }
        if (!await Credit_1.Credit.exists({ userId })) {
            await this.initializeUser(userId, plan);
        }
        const credit = await Credit_1.Credit.findOne({ userId });
        if (!credit) {
            return { allowed: false, count: 0, limit: limits.validationsPerMonth, reason: 'Failed to initialize credit record.' };
        }
        const now = new Date();
        const anchor = credit.monthAnchor || credit.createdAt;
        const sameMonth = !!anchor &&
            anchor.getFullYear() === now.getFullYear() &&
            anchor.getMonth() === now.getMonth();
        if (!sameMonth) {
            const reset = await Credit_1.Credit.findOneAndUpdate({ userId }, { $set: { validationsThisMonth: 1, monthAnchor: now } }, { new: true });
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
        const updated = await Credit_1.Credit.findOneAndUpdate({ userId, validationsThisMonth: { $lt: limits.validationsPerMonth } }, { $inc: { validationsThisMonth: 1 } }, { new: true });
        if (!updated) {
            const fresh = await Credit_1.Credit.findOne({ userId });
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
    static async refundQuotaSlot(userId) {
        await Credit_1.Credit.findOneAndUpdate({ userId, validationsThisMonth: { $gt: 0 } }, { $inc: { validationsThisMonth: -1 } });
    }
    /**
     * Check if user has sufficient credits for a request
     * SECURITY NOTE: This is INTERNAL-ONLY. External code should use reserveAndDeduct for atomic operations.
     * @internal
     */
    static async _checkCreditsInternal(userId, estimatedInputTokens, estimatedOutputTokens, maxRetries = 1) {
        const estimatedCost = estimatedInputTokens + estimatedOutputTokens;
        let credit = await Credit_1.Credit.findOne({ userId });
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
    static async checkCredits(userId, estimatedInputTokens, estimatedOutputTokens) {
        return this._checkCreditsInternal(userId, estimatedInputTokens, estimatedOutputTokens);
    }
    /**
     * Atomically check and reserve/deduct credits to prevent race conditions (TOCTOU fix)
     * CRITICAL FIX #2: Atomic initialization + deduction prevents double-spend race
     * Returns success only if credits were actually deducted
     */
    static async reserveAndDeduct(userId, inputTokens, outputTokens) {
        const cost = inputTokens + outputTokens;
        // Atomic operation: check balance >= cost AND deduct in one operation
        let credit = await Credit_1.Credit.findOneAndUpdate({ userId, creditBalance: { $gte: cost } }, {
            $inc: {
                creditBalance: -cost,
                totalUsed: cost
            }
        }, { new: true });
        if (!credit) {
            // Check if user exists - if not, atomically initialize with deduction attempt
            const userExists = await Credit_1.Credit.exists({ userId });
            if (!userExists) {
                // CRITICAL FIX #2: Atomic initialization with conditional deduction
                const userPlan = await this.getUserPlan(userId);
                const initBalance = this.initialCreditsFor(userPlan);
                if (initBalance < cost) {
                    try {
                        await Credit_1.Credit.create({
                            userId,
                            creditBalance: initBalance,
                            planType: userPlan,
                            totalUsed: 0
                        });
                    }
                    catch (err) {
                        if (err.code === 11000 || err.message?.includes('duplicate') || err.codeName === 'DuplicateKey') {
                            console.log('Race condition in user creation, continuing...');
                        }
                        else {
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
                    credit = await Credit_1.Credit.create({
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
                }
                catch (err) {
                    // Race condition: another request created the user first
                    // Now try normal atomic deduction
                    credit = await Credit_1.Credit.findOneAndUpdate({ userId, creditBalance: { $gte: cost } }, {
                        $inc: {
                            creditBalance: -cost,
                            totalUsed: cost
                        }
                    }, { new: true });
                    if (credit) {
                        return {
                            success: true,
                            newBalance: credit.creditBalance,
                            deducted: cost
                        };
                    }
                    // User exists but insufficient credits
                    const userCredit = await Credit_1.Credit.findOne({ userId });
                    return {
                        success: false,
                        newBalance: userCredit?.creditBalance ?? initBalance,
                        deducted: 0,
                        reason: `Insufficient credits. Need ${cost}, have ${userCredit?.creditBalance ?? 0}.`
                    };
                }
            }
            // User exists but insufficient credits
            const userCredit = await Credit_1.Credit.findOne({ userId });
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
    static async deductCredits(userId, inputTokens, outputTokens) {
        const cost = inputTokens + outputTokens;
        const credit = await Credit_1.Credit.findOneAndUpdate({ userId, creditBalance: { $gte: cost } }, {
            $inc: {
                creditBalance: -cost,
                totalUsed: cost
            }
        }, { new: true });
        if (!credit) {
            // Fix #4: Return actual balance instead of 0
            const userCredit = await Credit_1.Credit.findOne({ userId });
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
    static async deductActual(userId, tokensUsed) {
        if (!tokensUsed || tokensUsed <= 0)
            return;
        await Credit_1.Credit.findOneAndUpdate({ userId }, { $inc: { creditBalance: -tokensUsed, totalUsed: tokensUsed } });
    }
    /**
     * Check if user has any credits remaining (balance-only, no deduction).
     */
    static async hasCredits(userId) {
        const credit = await Credit_1.Credit.findOne({ userId }) ?? await this.initializeUser(userId, await this.getUserPlan(userId));
        const balance = credit?.creditBalance ?? 0;
        return { allowed: balance > 0, balance };
    }
    /**
     * Get user credit info
     */
    static async getCreditInfo(userId) {
        return await Credit_1.Credit.findOne({ userId });
    }
    /**
     * Add credits (for purchases or admin adjustments)
     */
    static async addCredits(userId, amount) {
        return await Credit_1.Credit.findOneAndUpdate({ userId }, { $inc: { creditBalance: amount } }, { new: true, upsert: true });
    }
    /**
     * Upgrade user to Pro plan (legacy convenience wrapper around setPlan)
     */
    static async upgradeToPro(userId) {
        return this.setPlan(userId, types_1.UserPlan.PRO);
    }
    /**
     * Calculate cost for a request
     */
    static calculateCost(inputTokens, outputTokens) {
        return inputTokens + outputTokens;
    }
}
exports.CreditService = CreditService;
//# sourceMappingURL=CreditService.js.map