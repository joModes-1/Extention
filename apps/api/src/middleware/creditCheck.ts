import { Response, NextFunction } from 'express';
import { CreditService } from '../services/CreditService';
import { AuthRequest } from './auth';
import { ModelProvider } from '../models/ModelProvider';
import { UserPlan } from '@ai-validator/shared/types';

/**
 * Credit gate middleware.
 * - BYOK users: skip entirely (they pay their AI provider directly)
 * - Everyone else: check that balance > 0 before allowing the request.
 *   Actual deduction happens AFTER the AI call using the real token count
 *   returned by the API (see CreditService.deductActual).
 */
export async function checkCreditsMiddleware(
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
    const userPlan = req.user.plan || UserPlan.FREE;
    const isByok = userPlan === UserPlan.FREE &&
      ((req as any).isByok ?? !!(await ModelProvider.exists({ userId })));
    if (isByok) {
      console.log(`[CreditCheck] BYOK user ${userId} — skipping credit gate`);
      (req as any).isByok = true;
      req.estimatedCost = { inputTokens: 0, outputTokens: 0, userId };
      return next();
    }

    // Check balance — reject if empty
    const { allowed, balance } = await CreditService.hasCredits(userId);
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
  } catch (error) {
    console.error('[CreditCheck] Error checking credits:', error);
    res.status(500).json({
      success: false,
      error: { code: 'CREDIT_CHECK_ERROR', message: 'Failed to verify credits' }
    });
  }
}

declare global {
  namespace Express {
    interface Request {
      isByok?: boolean;
      estimatedCost?: {
        inputTokens: number;
        outputTokens: number;
        userId?: string;
      };
    }
  }
}
