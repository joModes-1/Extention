"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.quotaCheckMiddleware = quotaCheckMiddleware;
const CreditService_1 = require("../services/CreditService");
const types_1 = require("@ai-validator/shared/types");
const plans_1 = require("../config/plans");
const logger_1 = require("../config/logger");
const ModelProvider_1 = require("../models/ModelProvider");
/**
 * Enforce per-plan monthly validation quota. Must run AFTER `authenticate`.
 * On allow: attaches { count, limit, plan } to req.quotaCheck and consumes one slot.
 * On deny: returns 429 with upgrade hint.
 *
 * BYOK users (own API key stored in ModelProvider) bypass quota entirely —
 * they are billed directly by the AI provider, not by us.
 *
 * Failures are quota-allowed-but-logged so a transient DB issue doesn't lock users out.
 */
async function quotaCheckMiddleware(req, res, next) {
    try {
        if (!req.user) {
            res.status(401).json({
                success: false,
                error: { code: 'UNAUTHORIZED', message: 'Authentication required' }
            });
            return;
        }
        // BYOK: only FREE plan users with their own API key bypass quota
        // Paid plan users (PRO, TEAM, ENTERPRISE) always use backend credentials
        const plan = req.user.plan || types_1.UserPlan.FREE;
        const isByok = plan === types_1.UserPlan.FREE && !!(await ModelProvider_1.ModelProvider.exists({ userId: req.user.id }));
        if (isByok) {
            logger_1.logger.info('[QuotaCheck] BYOK user — skipping quota', { userId: req.user.id });
            req.isByok = true;
            req.quotaCheck = { plan: 'byok', count: 0, limit: -1 };
            return next();
        }
        const result = await CreditService_1.CreditService.checkAndConsumeQuota(req.user.id, plan);
        if (!result.allowed) {
            const planInfo = (0, plans_1.getPlanInfo)(plan);
            res.status(429).json({
                success: false,
                error: {
                    code: 'QUOTA_EXCEEDED',
                    message: result.reason || 'Monthly validation quota exceeded',
                    plan: planInfo.id,
                    planName: planInfo.name,
                    count: result.count,
                    limit: result.limit,
                    upgradeUrl: '/dashboard/plan'
                }
            });
            return;
        }
        req.quotaCheck = {
            plan,
            count: result.count,
            limit: result.limit
        };
        next();
    }
    catch (err) {
        logger_1.logger.error('Quota check failed, allowing request', { error: err?.message });
        next();
    }
}
//# sourceMappingURL=quotaCheck.js.map