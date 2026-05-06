"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const auth_1 = require("../middleware/auth");
const Validation_1 = require("../models/Validation");
const redis_1 = require("../config/redis");
const config_1 = require("../config");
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
        // Calculate quotas based on plan
        const quotas = {
            free: { total: 100, ai: 10 },
            pro: { total: 2000, ai: 500 },
            team: { total: 10000, ai: 2000 },
            enterprise: { total: -1, ai: -1 } // Unlimited
        };
        const quota = quotas[plan] || quotas.free;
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
exports.default = router;
//# sourceMappingURL=usage.js.map