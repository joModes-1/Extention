"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const Validation_1 = require("../models/Validation");
const ValidationResult_1 = require("../models/ValidationResult");
const User_1 = require("../models/User");
const Credit_1 = require("../models/Credit");
const ModelProvider_1 = require("../models/ModelProvider");
const auth_1 = require("../middleware/auth");
const CreditService_1 = require("../services/CreditService");
const types_1 = require("@ai-validator/shared/types");
const logger_1 = require("../config/logger");
const router = (0, express_1.Router)();
// All admin routes require auth + admin role
router.use(auth_1.authenticate, auth_1.requireAdmin);
// GET /api/v1/admin/stats
router.get('/stats', async (_req, res) => {
    try {
        const now = new Date();
        const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const last24Hours = new Date(Date.now() - 24 * 60 * 60 * 1000);
        const [totalValidations, todayValidations, recentValidations, recentLatencies, activeUsers] = await Promise.all([
            Validation_1.Validation.countDocuments(),
            Validation_1.Validation.countDocuments({ startedAt: { $gte: todayStart } }),
            Validation_1.Validation.find({ startedAt: { $gte: last24Hours } }),
            Validation_1.Validation.find({ latencyMs: { $exists: true } }, { latencyMs: 1 }).sort({ startedAt: -1 }).limit(100),
            Validation_1.Validation.distinct('userId', { startedAt: { $gte: last24Hours } })
        ]);
        const cacheHits = recentValidations.filter(v => v.cacheHit).length;
        const failedValidations = recentValidations.filter(v => v.status === 'failed').length;
        res.json({
            success: true,
            data: {
                totalValidations,
                todayValidations,
                activeUsers: activeUsers.length,
                cacheHitRate: recentValidations.length > 0 ? cacheHits / recentValidations.length : 0,
                avgLatency: recentLatencies.length > 0
                    ? Math.round(recentLatencies.reduce((s, v) => s + (v.latencyMs || 0), 0) / recentLatencies.length)
                    : 0,
                errorRate: recentValidations.length > 0 ? failedValidations / recentValidations.length : 0
            }
        });
    }
    catch (error) {
        logger_1.logger.error('Failed to get admin stats', { error });
        res.status(500).json({ success: false, error: 'Failed to get statistics' });
    }
});
// GET /api/v1/admin/validations/recent
router.get('/validations/recent', async (req, res) => {
    try {
        const limit = Math.min(parseInt(req.query.limit) || 50, 200);
        const offset = parseInt(req.query.offset) || 0;
        const [validations, total] = await Promise.all([
            Validation_1.Validation.find({})
                .sort({ startedAt: -1 })
                .skip(offset)
                .limit(limit)
                .select({ fileName: 1, language: 1, status: 1, cacheHit: 1, latencyMs: 1, startedAt: 1, summary: 1, userId: 1 }),
            Validation_1.Validation.countDocuments()
        ]);
        res.json({
            success: true,
            data: validations.map(v => ({
                id: v._id,
                userId: v.userId,
                fileName: v.fileName || 'Unknown',
                language: v.language || 'unknown',
                status: v.status,
                issueCount: v.summary?.issuesBySeverity
                    ? Object.values(v.summary.issuesBySeverity).reduce((s, c) => s + c, 0)
                    : 0,
                cacheHit: v.cacheHit || false,
                latencyMs: v.latencyMs || 0,
                createdAt: v.startedAt
            })),
            pagination: { offset, limit, total }
        });
    }
    catch (error) {
        logger_1.logger.error('Failed to get recent validations', { error });
        res.status(500).json({ success: false, error: 'Failed to get recent validations' });
    }
});
// GET /api/v1/admin/validations/:id
router.get('/validations/:id', async (req, res) => {
    try {
        const validation = await Validation_1.Validation.findById(req.params.id);
        if (!validation) {
            return res.status(404).json({ success: false, error: 'Validation not found' });
        }
        const issues = await ValidationResult_1.ValidationResult.find({ validationId: validation._id });
        res.json({ success: true, data: { ...validation.toObject(), issues } });
    }
    catch (error) {
        logger_1.logger.error('Failed to get validation details', { error });
        res.status(500).json({ success: false, error: 'Failed to get validation details' });
    }
});
// GET /api/v1/admin/analytics/usage
router.get('/analytics/usage', async (req, res) => {
    try {
        const days = Math.min(parseInt(req.query.days) || 7, 90);
        const startDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
        const dailyUsage = await Validation_1.Validation.aggregate([
            { $match: { startedAt: { $gte: startDate } } },
            {
                $group: {
                    _id: { $dateToString: { format: '%Y-%m-%d', date: '$startedAt' } },
                    count: { $sum: 1 },
                    avgLatency: { $avg: '$latencyMs' },
                    cacheHits: { $sum: { $cond: ['$cacheHit', 1, 0] } },
                    errors: { $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] } }
                }
            },
            { $sort: { _id: 1 } }
        ]);
        res.json({ success: true, data: dailyUsage });
    }
    catch (error) {
        logger_1.logger.error('Failed to get usage analytics', { error });
        res.status(500).json({ success: false, error: 'Failed to get usage analytics' });
    }
});
// GET /api/v1/admin/users
router.get('/users', async (req, res) => {
    try {
        const limit = Math.min(parseInt(req.query.limit) || 50, 200);
        const offset = parseInt(req.query.offset) || 0;
        const [users, total] = await Promise.all([
            User_1.User.find({}).select('-password -apiKeyHashes -apiKeys').sort({ createdAt: -1 }).skip(offset).limit(limit),
            User_1.User.countDocuments()
        ]);
        const userIds = users.map(u => u.id);
        // Attach credit balances
        const credits = await Credit_1.Credit.find({ userId: { $in: userIds } }).select('userId creditBalance validationsThisMonth');
        const creditMap = new Map(credits.map(c => [String(c.userId), c]));
        // Attach BYOK flag (has at least one model provider)
        const byokProviders = await ModelProvider_1.ModelProvider.find({ userId: { $in: userIds } }).select('userId');
        const byokSet = new Set(byokProviders.map(p => String(p.userId)));
        res.json({
            success: true,
            data: users.map(u => ({
                ...u.toJSON(),
                creditBalance: CreditService_1.CreditService.tokensToCredits(creditMap.get(u.id)?.creditBalance ?? 0),
                validationsThisMonth: creditMap.get(u.id)?.validationsThisMonth ?? 0,
                hasByok: byokSet.has(u.id)
            })),
            pagination: { offset, limit, total }
        });
    }
    catch (error) {
        logger_1.logger.error('Failed to get users', { error });
        res.status(500).json({ success: false, error: 'Failed to get users' });
    }
});
// PATCH /api/v1/admin/users/:id/plan
router.patch('/users/:id/plan', async (req, res) => {
    try {
        const { plan } = req.body;
        if (!Object.values(types_1.UserPlan).includes(plan)) {
            return res.status(400).json({ success: false, error: 'Invalid plan' });
        }
        const user = await User_1.User.findByIdAndUpdate(req.params.id, { plan }, { new: true });
        if (!user)
            return res.status(404).json({ success: false, error: 'User not found' });
        const credit = await CreditService_1.CreditService.setPlan(req.params.id, plan);
        logger_1.logger.info('Admin changed user plan', { adminId: req.user?.id, targetId: req.params.id, plan });
        res.json({ success: true, data: { id: user.id, plan, creditBalance: credit?.creditBalance ?? 0 } });
    }
    catch (error) {
        logger_1.logger.error('Failed to update user plan', { error });
        res.status(500).json({ success: false, error: 'Failed to update plan' });
    }
});
// DELETE /api/v1/admin/users/:id
router.delete('/users/:id', async (req, res) => {
    try {
        if (req.params.id === req.user?.id) {
            return res.status(400).json({ success: false, error: 'Cannot delete your own account' });
        }
        const user = await User_1.User.findById(req.params.id);
        if (!user)
            return res.status(404).json({ success: false, error: 'User not found' });
        await Promise.all([
            User_1.User.findByIdAndDelete(req.params.id),
            Credit_1.Credit.deleteMany({ userId: req.params.id }),
            ModelProvider_1.ModelProvider.deleteMany({ userId: req.params.id }),
        ]);
        logger_1.logger.info('Admin deleted user', { adminId: req.user?.id, deletedUserId: req.params.id, email: user.email });
        res.json({ success: true, data: { message: `Account ${user.email} deleted` } });
    }
    catch (error) {
        logger_1.logger.error('Failed to delete user', { error });
        res.status(500).json({ success: false, error: 'Failed to delete account' });
    }
});
// PATCH /api/v1/admin/users/:id/role
router.patch('/users/:id/role', async (req, res) => {
    try {
        const { role } = req.body;
        if (!Object.values(types_1.UserRole).includes(role)) {
            return res.status(400).json({ success: false, error: 'Invalid role' });
        }
        const user = await User_1.User.findByIdAndUpdate(req.params.id, { role }, { new: true });
        if (!user)
            return res.status(404).json({ success: false, error: 'User not found' });
        logger_1.logger.info('Admin changed user role', { adminId: req.user?.id, targetId: req.params.id, role });
        res.json({ success: true, data: { id: user.id, role } });
    }
    catch (error) {
        logger_1.logger.error('Failed to update user role', { error });
        res.status(500).json({ success: false, error: 'Failed to update role' });
    }
});
exports.default = router;
//# sourceMappingURL=admin.js.map