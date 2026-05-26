"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.checkCreditsMiddleware = checkCreditsMiddleware;
const CreditService_1 = require("../services/CreditService");
const ModelProvider_1 = require("../models/ModelProvider");
const types_1 = require("@ai-validator/shared/types");
/**
 * Credit gate middleware.
 * - BYOK users: skip entirely (they pay their AI provider directly)
 * - Everyone else: check that balance > 0 before allowing the request.
 *   Actual deduction happens AFTER the AI call using the real token count
 *   returned by the API (see CreditService.deductActual).
 */
async function checkCreditsMiddleware(req, res, next) {
    try {
        if (!req.user) {
            res.status(401).json({
                success: false,
                error: { code: 'UNAUTHORIZED', message: 'Authentication required' }
            });
            return;
        }
        if (!req.user.id || typeof req.user.id !== 'string') {
            res.status(401).json({
                success: false,
                error: { code: 'UNAUTHORIZED', message: 'Invalid user authentication' }
            });
            return;
        }
        const userId = req.user.id;
        // BYOK: only FREE plan users with their own API key bypass credits
        // Paid plan users (PRO, TEAM, ENTERPRISE) always use backend credentials
        const userPlan = req.user.plan || types_1.UserPlan.FREE;
        const isByok = userPlan === types_1.UserPlan.FREE &&
            (req.isByok ?? !!(await ModelProvider_1.ModelProvider.exists({ userId })));
        if (isByok) {
            console.log(`[CreditCheck] BYOK user ${userId} — skipping credit gate`);
            req.isByok = true;
            req.estimatedCost = { inputTokens: 0, outputTokens: 0, userId };
            return next();
        }
        // Check balance — reject if empty
        const { allowed, balance } = await CreditService_1.CreditService.hasCredits(userId);
        if (!allowed) {
            console.log(`[CreditCheck] BLOCKED userId:${userId} balance:${balance}`);
            res.status(403).json({
                success: false,
                error: {
                    code: 'INSUFFICIENT_CREDITS',
                    message: 'You have no credits remaining. Upgrade your plan to continue.'
                }
            });
            return;
        }
        // Attach userId so validate routes can call deductActual after the AI call
        req.estimatedCost = { inputTokens: 0, outputTokens: 0, userId };
        next();
    }
    catch (error) {
        console.error('[CreditCheck] Error checking credits:', error);
        res.status(500).json({
            success: false,
            error: { code: 'CREDIT_CHECK_ERROR', message: 'Failed to verify credits' }
        });
    }
}
//# sourceMappingURL=creditCheck.js.map