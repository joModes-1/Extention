import { Router } from 'express';
import { Validation } from '../models/Validation';
import { ValidationResult } from '../models/ValidationResult';
import { User } from '../models/User';
import { Credit } from '../models/Credit';
import { ModelProvider } from '../models/ModelProvider';
import { authenticate, requireAdmin, AuthRequest } from '../middleware/auth';
import { CreditService } from '../services/CreditService';
import { PlatformSettingsService } from '../services/PlatformSettingsService';
import { UserPlan, UserRole } from '@ai-validator/shared/types';
import { logger } from '../config/logger';

const router: ReturnType<typeof Router> = Router();

// All admin routes require auth + admin role
router.use(authenticate, requireAdmin);

// GET /api/v1/admin/stats
router.get('/stats', async (_req, res) => {
  try {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const last24Hours = new Date(Date.now() - 24 * 60 * 60 * 1000);

    const [totalValidations, todayValidations, recentValidations, recentLatencies, activeUsers] = await Promise.all([
      Validation.countDocuments(),
      Validation.countDocuments({ startedAt: { $gte: todayStart } }),
      Validation.find({ startedAt: { $gte: last24Hours } }),
      Validation.find({ latencyMs: { $exists: true } }, { latencyMs: 1 }).sort({ startedAt: -1 }).limit(100),
      Validation.distinct('userId', { startedAt: { $gte: last24Hours } })
    ]);

    const cacheHits = recentValidations.filter(v => v.cacheHit).length;
    const failedValidations = recentValidations.filter(v => v.status === 'failed').length;

    // Grand totals across ALL users: real input/output tokens + OpenRouter cost.
    const tokenTotals = await CreditService.getGlobalTokenTotals();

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
        errorRate: recentValidations.length > 0 ? failedValidations / recentValidations.length : 0,
        totalInputTokens: tokenTotals.totalInputTokens,
        totalOutputTokens: tokenTotals.totalOutputTokens,
        totalTokens: tokenTotals.totalTokens,
        totalPriceUsd: tokenTotals.totalPriceUsd
      }
    });
  } catch (error) {
    logger.error('Failed to get admin stats', { error });
    res.status(500).json({ success: false, error: 'Failed to get statistics' });
  }
});

// GET /api/v1/admin/validations/recent
router.get('/validations/recent', async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit as string) || 50, 200);
    const offset = parseInt(req.query.offset as string) || 0;

    const [validations, total] = await Promise.all([
      Validation.find({})
        .sort({ startedAt: -1 })
        .skip(offset)
        .limit(limit)
        .select({ fileName: 1, language: 1, status: 1, cacheHit: 1, latencyMs: 1, startedAt: 1, summary: 1, userId: 1 }),
      Validation.countDocuments()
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
          ? Object.values(v.summary.issuesBySeverity).reduce((s: number, c: any) => s + c, 0)
          : 0,
        cacheHit: v.cacheHit || false,
        latencyMs: v.latencyMs || 0,
        createdAt: v.startedAt
      })),
      pagination: { offset, limit, total }
    });
  } catch (error) {
    logger.error('Failed to get recent validations', { error });
    res.status(500).json({ success: false, error: 'Failed to get recent validations' });
  }
});

// GET /api/v1/admin/validations/:id
router.get('/validations/:id', async (req, res) => {
  try {
    const validation = await Validation.findById(req.params.id);
    if (!validation) {
      return res.status(404).json({ success: false, error: 'Validation not found' });
    }
    const issues = await ValidationResult.find({ validationId: validation._id });
    res.json({ success: true, data: { ...validation.toObject(), issues } });
  } catch (error) {
    logger.error('Failed to get validation details', { error });
    res.status(500).json({ success: false, error: 'Failed to get validation details' });
  }
});

// GET /api/v1/admin/analytics/usage
router.get('/analytics/usage', async (req, res) => {
  try {
    const days = Math.min(parseInt(req.query.days as string) || 7, 90);
    const startDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const dailyUsage = await Validation.aggregate([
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
  } catch (error) {
    logger.error('Failed to get usage analytics', { error });
    res.status(500).json({ success: false, error: 'Failed to get usage analytics' });
  }
});

// GET /api/v1/admin/users
router.get('/users', async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit as string) || 50, 200);
    const offset = parseInt(req.query.offset as string) || 0;

    const [users, total] = await Promise.all([
      // Exclude sensitive credential fields from admin response (S-32).
      User.find({}).select('-password -apiKeyHashes -apiKeys -emailVerificationCode -emailVerificationExpiry').sort({ createdAt: -1 }).skip(offset).limit(limit),
      User.countDocuments()
    ]);

    const userIds = users.map(u => u.id);

    // Attach credit balances + lifetime token usage
    const credits = await Credit.find({ userId: { $in: userIds } })
      .select('userId creditBalance validationsThisMonth totalUsed totalInputTokens totalOutputTokens');
    const creditMap = new Map(credits.map(c => [String(c.userId), c]));

    // Attach BYOK flag (has at least one model provider)
    const byokProviders = await ModelProvider.find({ userId: { $in: userIds } }).select('userId');
    const byokSet = new Set(byokProviders.map(p => String(p.userId)));

    res.json({
      success: true,
      data: users.map(u => {
        const c = creditMap.get(u.id);
        const inTok = c?.totalInputTokens ?? 0;
        const outTok = c?.totalOutputTokens ?? 0;
        return {
          ...u.toJSON(),
          creditBalance: CreditService.tokensToCredits(c?.creditBalance ?? 0),
          validationsThisMonth: c?.validationsThisMonth ?? 0,
          hasByok: byokSet.has(u.id),
          // Real lifetime token usage + OpenRouter cost for this user.
          totalInputTokens: inTok,
          totalOutputTokens: outTok,
          totalTokens: inTok + outTok,
          priceUsd: CreditService.priceUsd(inTok, outTok),
        };
      }),
      pagination: { offset, limit, total }
    });
  } catch (error) {
    logger.error('Failed to get users', { error });
    res.status(500).json({ success: false, error: 'Failed to get users' });
  }
});

// PATCH /api/v1/admin/users/:id/plan
router.patch('/users/:id/plan', async (req: AuthRequest, res) => {
  try {
    const { plan } = req.body;
    if (!Object.values(UserPlan).includes(plan)) {
      return res.status(400).json({ success: false, error: 'Invalid plan' });
    }
    const user = await User.findByIdAndUpdate(req.params.id, { plan }, { new: true });
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    const credit = await CreditService.setPlan(req.params.id, plan);
    logger.info('Admin changed user plan', { adminId: req.user?.id, targetId: req.params.id, plan });

    res.json({ success: true, data: { id: user.id, plan, creditBalance: credit?.creditBalance ?? 0 } });
  } catch (error) {
    logger.error('Failed to update user plan', { error });
    res.status(500).json({ success: false, error: 'Failed to update plan' });
  }
});

// DELETE /api/v1/admin/users/:id
router.delete('/users/:id', async (req: AuthRequest, res) => {
  try {
    if (req.params.id === req.user?.id) {
      return res.status(400).json({ success: false, error: 'Cannot delete your own account' });
    }
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    await Promise.all([
      User.findByIdAndDelete(req.params.id),
      Credit.deleteMany({ userId: req.params.id }),
      ModelProvider.deleteMany({ userId: req.params.id }),
    ]);

    logger.info('Admin deleted user', { adminId: req.user?.id, deletedUserId: req.params.id, email: user.email });
    res.json({ success: true, data: { message: `Account ${user.email} deleted` } });
  } catch (error) {
    logger.error('Failed to delete user', { error });
    res.status(500).json({ success: false, error: 'Failed to delete account' });
  }
});

// PATCH /api/v1/admin/users/:id/role
router.patch('/users/:id/role', async (req: AuthRequest, res) => {
  try {
    const { role } = req.body;
    if (!Object.values(UserRole).includes(role)) {
      return res.status(400).json({ success: false, error: 'Invalid role' });
    }
    const user = await User.findByIdAndUpdate(req.params.id, { role }, { new: true });
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    logger.info('Admin changed user role', { adminId: req.user?.id, targetId: req.params.id, role });
    res.json({ success: true, data: { id: user.id, role } });
  } catch (error) {
    logger.error('Failed to update user role', { error });
    res.status(500).json({ success: false, error: 'Failed to update role' });
  }
});

// GET /api/v1/admin/settings/payments — current provider toggle state.
router.get('/settings/payments', async (_req: AuthRequest, res) => {
  try {
    const providers = await PlatformSettingsService.getPaymentProviders();
    res.json({ success: true, data: providers });
  } catch (error) {
    logger.error('Failed to load payment settings', { error });
    res.status(500).json({ success: false, error: 'Failed to load payment settings' });
  }
});

// PUT /api/v1/admin/settings/payments — enable/disable PesaPal and/or Paddle.
// Body: { pesapal: boolean, paddle: boolean }. At least one must stay enabled.
router.put('/settings/payments', async (req: AuthRequest, res) => {
  try {
    const pesapal = !!req.body?.pesapal;
    const paddle = !!req.body?.paddle;
    const providers = await PlatformSettingsService.setPaymentProviders({ pesapal, paddle }, req.user!.id);
    logger.info('Admin updated payment provider settings', { adminId: req.user?.id, providers });
    res.json({ success: true, data: providers });
  } catch (error: any) {
    const message = error?.message || 'Failed to update payment settings';
    const status = message.includes('At least one') ? 400 : 500;
    if (status === 500) logger.error('Failed to update payment settings', { error });
    res.status(status).json({ success: false, error: message });
  }
});

export default router;
