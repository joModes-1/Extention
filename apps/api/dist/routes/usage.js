"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const auth_1 = require("../middleware/auth");
const Validation_1 = require("../models/Validation");
const redis_1 = require("../config/redis");
const config_1 = require("../config");
const CreditService_1 = require("../services/CreditService");
const router = (0, express_1.Router)();
// Get current usage
router.get('/', auth_1.authenticate, async (req, res, next) => {
    try {
        const userId = req.user.id;
        const plan = req.user.plan;
        // Get current month's usage
        const startOfMonth = new Date();
        startOfMonth.setDate(1);
        startOfMonth.setHours(0, 0, 0, 0);
        const validationCount = await Validation_1.Validation.countDocuments({
            userId,
            startedAt: { $gte: startOfMonth }
        });
        const aiValidationCount = await Validation_1.Validation.countDocuments({
            userId,
            startedAt: { $gte: startOfMonth },
            'summary.sources': { $in: ['gpt-4', 'claude-3', 'gemini-pro'] }
        });
        // Get rate limit info from Redis
        const redis = await (0, redis_1.getRedisClient)();
        const rateLimitKey = `ratelimit:user:${userId}`;
        const currentCount = redis ? await redis.get(rateLimitKey) : null;
        // Pull quota from the central plan config so it stays in sync with enforcement
        const { getPlanLimits } = require('../config/plans');
        const planLimits = getPlanLimits(plan);
        const quota = {
            total: planLimits.validationsPerMonth,
            ai: planLimits.validationsPerMonth === -1 ? -1 : Math.floor(planLimits.validationsPerMonth / 4)
        };
        res.json({
            success: true,
            data: {
                plan,
                usage: {
                    total: validationCount,
                    ai: aiValidationCount,
                    currentRateLimit: currentCount ? parseInt(currentCount) : 0
                },
                quota,
                resetDate: new Date(startOfMonth.getTime() + 30 * 24 * 60 * 60 * 1000),
                rateLimits: config_1.config.rateLimits[plan]
            }
        });
    }
    catch (error) {
        next(error);
    }
});
// Get usage history
router.get('/history', auth_1.authenticate, async (req, res, next) => {
    try {
        const { days = 30 } = req.query;
        const userId = req.user.id;
        const startDate = new Date();
        startDate.setDate(startDate.getDate() - Number(days));
        // Aggregate daily usage
        const history = await Validation_1.Validation.aggregate([
            {
                $match: {
                    userId,
                    startedAt: { $gte: startDate }
                }
            },
            {
                $group: {
                    _id: {
                        year: { $year: '$startedAt' },
                        month: { $month: '$startedAt' },
                        day: { $dayOfMonth: '$startedAt' }
                    },
                    total: { $sum: 1 },
                    linesReviewed: { $sum: '$linesReviewed' },
                    cacheHits: {
                        $sum: { $cond: ['$cacheHit', 1, 0] }
                    },
                    avgLatency: { $avg: '$latencyMs' },
                    errors: {
                        $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] }
                    },
                    bySeverity: {
                        $push: '$summary.issuesBySeverity'
                    }
                }
            },
            {
                $sort: { '_id.year': -1, '_id.month': -1, '_id.day': -1 }
            },
            {
                $project: {
                    date: {
                        $dateFromParts: {
                            year: '$_id.year',
                            month: '$_id.month',
                            day: '$_id.day'
                        }
                    },
                    total: 1,
                    linesReviewed: 1,
                    cacheHits: 1,
                    avgLatency: 1,
                    errors: 1,
                    cacheHitRate: {
                        $cond: [
                            { $gt: ['$total', 0] },
                            { $divide: ['$cacheHits', '$total'] },
                            0
                        ]
                    }
                }
            }
        ]);
        res.json({
            success: true,
            data: { history }
        });
    }
    catch (error) {
        next(error);
    }
});
// Get validation statistics
router.get('/stats', auth_1.authenticate, async (req, res, next) => {
    try {
        const userId = req.user.id;
        const [totalValidations, successfulValidations, avgLatency, topLanguages, severityDistribution] = await Promise.all([
            Validation_1.Validation.countDocuments({ userId }),
            Validation_1.Validation.countDocuments({ userId, status: 'succeeded' }),
            Validation_1.Validation.aggregate([
                { $match: { userId, latencyMs: { $exists: true } } },
                { $group: { _id: null, avg: { $avg: '$latencyMs' } } }
            ]),
            Validation_1.Validation.aggregate([
                { $match: { userId } },
                { $group: { _id: '$language', count: { $sum: 1 } } },
                { $sort: { count: -1 } },
                { $limit: 5 }
            ]),
            Validation_1.Validation.aggregate([
                { $match: { userId } },
                {
                    $group: {
                        _id: null,
                        critical: { $sum: '$summary.issuesBySeverity.critical' },
                        major: { $sum: '$summary.issuesBySeverity.major' },
                        minor: { $sum: '$summary.issuesBySeverity.minor' },
                        info: { $sum: '$summary.issuesBySeverity.info' }
                    }
                }
            ])
        ]);
        res.json({
            success: true,
            data: {
                totalValidations,
                successfulValidations,
                successRate: totalValidations > 0
                    ? successfulValidations / totalValidations
                    : 0,
                avgLatency: avgLatency[0]?.avg || 0,
                topLanguages: topLanguages.map(l => ({
                    language: l._id,
                    count: l.count
                })),
                severityDistribution: severityDistribution[0] || {
                    critical: 0,
                    major: 0,
                    minor: 0,
                    info: 0
                }
            }
        });
    }
    catch (error) {
        next(error);
    }
});
// Get credit balance
router.get('/credits', auth_1.authenticate, async (req, res, next) => {
    try {
        const userId = req.user.id;
        const credit = await CreditService_1.CreditService.getCreditInfo(userId);
        const rawBalance = credit?.creditBalance ?? 0;
        const rawUsed = credit?.totalUsed ?? 0;
        res.json({
            success: true,
            data: {
                creditBalance: CreditService_1.CreditService.tokensToCredits(rawBalance),
                totalUsed: CreditService_1.CreditService.tokensToCredits(rawUsed),
                plan: req.user.plan
            }
        });
    }
    catch (error) {
        next(error);
    }
});
exports.default = router;
//# sourceMappingURL=usage.js.map