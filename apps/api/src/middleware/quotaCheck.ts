import { Response, NextFunction } from 'express';
import { CreditService } from '../services/CreditService';
import { AuthRequest } from './auth';
import { UserPlan } from '@ai-validator/shared/types';
import { getPlanInfo } from '../config/plans';
import { logger } from '../config/logger';
import { ModelProvider } from '../models/ModelProvider';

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
export async function quotaCheckMiddleware(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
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
    const plan = req.user.plan || UserPlan.FREE;
    const isByok = plan === UserPlan.FREE && !!(await ModelProvider.exists({ userId: req.user.id }));
    if (isByok) {
      logger.info('[QuotaCheck] BYOK user — skipping quota', { userId: req.user.id });
      (req as any).isByok = true;
      (req as any).quotaCheck = { plan: 'byok', count: 0, limit: -1 };
      return next();
    }

    const result = await CreditService.checkAndConsumeQuota(req.user.id, plan);

    if (!result.allowed) {
      const planInfo = getPlanInfo(plan);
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

    (req as any).quotaCheck = {
      plan,
      count: result.count,
      limit: result.limit
    };

    next();
  } catch (err: any) {
    logger.error('Quota check failed, allowing request', { error: err?.message });
    next();
  }
}
