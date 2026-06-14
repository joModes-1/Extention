/**
 * BillingService — thin presentation layer over CreditService and plans.ts.
 *
 * HISTORY: This file previously held a parallel in-memory subscription/usage
 * system with hardcoded plan limits that contradicted config/plans.ts (C-01/C-07).
 * Both conflicts are resolved:
 *  - Plan limits now come exclusively from config/plans.ts (single source of truth)
 *  - Subscription state comes from CreditService / MongoDB (no in-memory Maps)
 *
 * NOTE: processPayment is intentionally a stub — real payments go through
 * PesaPalService + routes/plan.ts + CreditService.setPlan().
 */

import { PLAN_CONFIG, PUBLIC_PLANS, getPlanInfo, getPlanLimits, type PlanInfo } from '../config/plans';
import { CreditService } from './CreditService';
import { UserPlan } from '@ai-validator/shared/types';
import { logger } from '../config/logger';

export { PlanInfo };

export class BillingService {
  /** All public-facing plan definitions from the single source of truth. */
  getPlans(): PlanInfo[] {
    return PUBLIC_PLANS.map(id => PLAN_CONFIG[id]);
  }

  getPlan(planId: string): PlanInfo | undefined {
    return getPlanInfo(planId as UserPlan);
  }

  /**
   * Check whether a user is within their monthly validation quota.
   * Delegates to CreditService (MongoDB) — no in-memory state.
   */
  async checkLimits(userId: string, type: 'validation' | 'aiCall'): Promise<boolean> {
    try {
      const credit = await CreditService.getCreditInfo(userId);
      if (!credit) return true; // Uninitialised = allow through

      const limits = getPlanLimits(credit.planType as UserPlan);
      if (type === 'validation') {
        return limits.validationsPerMonth === -1 ||
               credit.validationsThisMonth < limits.validationsPerMonth;
      }
      // aiCall limit not separately tracked in CreditService — treat as allowed
      return true;
    } catch (err) {
      logger.error('[BillingService] checkLimits failed', err);
      return true; // fail open
    }
  }

  /**
   * Stub — real payments are handled by PesaPalService + routes/plan.ts.
   * This method exists so callers don't break; it does not process payments.
   */
  async processPayment(_userId: string, _amount: number, _method: any): Promise<boolean> {
    logger.warn('[BillingService] processPayment is a stub — use PesaPalService for real payments');
    return false;
  }
}

export const billingService = new BillingService();
