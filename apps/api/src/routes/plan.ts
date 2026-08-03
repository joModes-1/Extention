import { Router, type Request, type Response } from 'express';
import crypto from 'crypto';
import { authenticate, AuthRequest } from '../middleware/auth';
import { CreditService } from '../services/CreditService';
import { User } from '../models/User';
import { PendingPayment } from '../models/PendingPayment';
import { PesaPalService } from '../services/PesaPalService';
import { ValidationWalletService } from '../services/ValidationWalletService';
import { UserPlan } from '@ai-validator/shared/types';
import { PLAN_CONFIG, PUBLIC_PLANS, getPlanInfo } from '../config/plans';
import { logger } from '../config/logger';

const router: ReturnType<typeof Router> = Router();

// L-16: PLAN_PRICES was hardcoded to PRO only — any new paid plan silently returned
// "Plan transition not supported". Derive from PLAN_CONFIG (single source of truth).
const PLAN_PRICES: Partial<Record<UserPlan, number>> = Object.fromEntries(
  Object.entries(PLAN_CONFIG)
    .filter(([, info]) => info.priceUsd !== null && info.priceUsd > 0)
    .map(([plan, info]) => [plan, info.priceUsd as number])
) as Partial<Record<UserPlan, number>>;
const PLAN_CURRENCY = 'USD';

/**
 * GET /api/v1/plan/list
 */
router.get('/list', (_req, res) => {
  const plans = PUBLIC_PLANS.map((id) => {
    const info = PLAN_CONFIG[id];
    return {
      id: info.id,
      name: info.name,
      priceUsd: info.priceUsd,
      priceLabel: info.priceLabel,
      description: info.description,
      features: info.features,
      cta: info.cta,
      limits: {
        validationsPerMonth: info.limits.validationsPerMonth,
        rpm: info.limits.rpm
      }
    };
  });
  res.json({ success: true, data: { plans } });
});

/**
 * GET /api/v1/plan/me
 */
router.get('/me', authenticate, async (req: AuthRequest, res, next) => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, error: { message: 'Not authenticated' } });
      return;
    }
    const plan = req.user.plan || UserPlan.FREE;
    const planInfo = getPlanInfo(plan);
    const credit = await CreditService.getCreditInfo(req.user.id);

    res.json({
      success: true,
      data: {
        plan: planInfo.id,
        planName: planInfo.name,
        priceUsd: planInfo.priceUsd,
        priceLabel: planInfo.priceLabel,
        description: planInfo.description,
        features: planInfo.features,
        usage: {
          validationsThisMonth: credit?.validationsThisMonth ?? 0,
          validationsLimit: planInfo.limits.validationsPerMonth,
          creditBalance: credit?.creditBalance ?? 0,
          totalCreditsUsed: credit?.totalUsed ?? 0
        },
        limits: planInfo.limits
      }
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/v1/plan/upgrade
 * Initiates a PesaPal payment for the requested plan.
 * Returns { paymentUrl } so the dashboard can redirect.
 */
router.post('/upgrade', authenticate, async (req: AuthRequest, res, next) => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, error: { message: 'Not authenticated' } });
      return;
    }

    const target = String(req.body?.plan || '').toLowerCase() as UserPlan;
    if (!Object.values(UserPlan).includes(target)) {
      res.status(400).json({ success: false, error: { message: 'Invalid plan' } });
      return;
    }

    if (target === UserPlan.ENTERPRISE || target === UserPlan.TEAM) {
      res.json({
        success: true,
        data: {
          status: 'contact-sales',
          message: 'Please contact sales@afya.ai to activate this plan.'
        }
      });
      return;
    }

    if (target === UserPlan.FREE) {
      // Downgrade to free immediately (no payment needed)
      await User.findByIdAndUpdate(req.user.id, { plan: UserPlan.FREE });
      await CreditService.setPlan(req.user.id, UserPlan.FREE);
      res.json({ success: true, data: { status: 'active', plan: UserPlan.FREE } });
      return;
    }

    const price = PLAN_PRICES[target];
    if (!price) {
      res.status(400).json({ success: false, error: { message: 'Plan transition not supported' } });
      return;
    }

    const firstName = String(req.body?.firstName || req.user.email.split('@')[0]).trim();
    const lastName = String(req.body?.lastName || '').trim();
    const phone = String(req.body?.phone || '').trim();
    const card = req.body?.card ?? null;

    const reference = crypto.randomBytes(12).toString('hex');
    const dashboardOrigin = process.env.DASHBOARD_URL || 'http://localhost:3001';

    // Call PesaPal checkout (card is optional - user enters on PesaPal page)
    const checkoutResult = await PesaPalService.checkout({
      reference,
      amount: price,
      currency: PLAN_CURRENCY,
      description: `AI Validator – ${target} plan`,
      email: req.user.email,
      firstName,
      lastName,
      phone,
      card,
      redirectUrl: `${dashboardOrigin}/payment-callback`
    });

    const { orderTrackingId } = checkoutResult;
    
    // Get PesaPal payment URL
    const paymentUrl = `https://pay.pesapal.com/iframe/PesapalIframe3/Index?OrderTrackingId=${orderTrackingId}`;

    // Persist so the IPN/verify routes can find this payment
    await PendingPayment.create({
      userId: req.user.id,
      kind: 'plan',
      targetPlan: target,
      orderTrackingId,
      amount: Math.round(price * 100), // DI-01: store as integer cents
      currency: PLAN_CURRENCY
    });

    logger.info('PesaPal checkout initiated', { userId: req.user.id, plan: target, orderTrackingId });

    res.json({ success: true, data: { orderTrackingId, paymentUrl } });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/plan/ipn
 * PesaPal fires this when a payment status changes.
 * Must respond 200 immediately; no auth.
 */
router.get('/ipn', async (req, res) => {
  const orderTrackingId = String(req.query.orderTrackingId || '');
  const notificationType = String(req.query.pesapalNotificationType || '');

  // Always acknowledge to stop PesaPal retries
  res.status(200).json({ orderNotificationType: notificationType, orderTrackingId, status: '200' });

  if (!orderTrackingId) return;

  try {
    const token = await PesaPalService.getToken();
    const status = await PesaPalService.getTransactionStatus(token, orderTrackingId);
    logger.info('PesaPal IPN received', { orderTrackingId, status });

    if (status === 'COMPLETED') {
      // Atomic findOneAndUpdate — only one concurrent IPN delivery wins the race.
      // findOne + save was TOCTOU: two deliveries could both see paidAt unset,
      // then both apply the upgrade (R-01 / R-02 / SEC-P1-08).
      // new: false returns the ORIGINAL doc so we know which plan/userId to use.
      const pending = await PendingPayment.findOneAndUpdate(
        { orderTrackingId, paidAt: null },
        { $set: { paidAt: new Date() } },
        { new: false }
      );
      if (!pending) {
        // Either not found or already processed — idempotent, nothing to do.
        return;
      }

      if (pending.kind === 'wallet') {
        // Validation-wallet top-up: fund real budget = paid / markup (done in service).
        await ValidationWalletService.topUp(pending.userId, pending.amount / 100);
        logger.info('Validation wallet topped up via IPN', { userId: pending.userId, amountUsd: pending.amount / 100 });
      } else if (pending.targetPlan) {
        await User.findByIdAndUpdate(pending.userId, { plan: pending.targetPlan });
        await CreditService.setPlan(pending.userId, pending.targetPlan);
        logger.info('Plan upgraded via IPN', { userId: pending.userId, plan: pending.targetPlan });
      }
    }
  } catch (err) {
    logger.error('PesaPal IPN processing error', { orderTrackingId, error: err });
  }
});

/**
 * GET /api/v1/plan/verify/:orderTrackingId
 * Dashboard polls this after returning from PesaPal redirect.
 */
router.get('/verify/:orderTrackingId', authenticate, async (req: AuthRequest, res, next) => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, error: { message: 'Not authenticated' } });
      return;
    }

    const { orderTrackingId } = req.params;
    const pending = await PendingPayment.findOne({ orderTrackingId, userId: req.user.id });
    if (!pending) {
      res.status(404).json({ success: false, error: { message: 'Payment not found' } });
      return;
    }

    if (pending.paidAt) {
      res.json({ success: true, data: { status: 'completed', plan: pending.targetPlan } });
      return;
    }

    // Check live status from PesaPal
    const token = await PesaPalService.getToken();
    const rawStatus = await PesaPalService.getTransactionStatus(token, orderTrackingId);
    const status = (rawStatus || '').toUpperCase();
    logger.info('PesaPal verify status', { orderTrackingId, rawStatus, status, userId: req.user.id });

    if (status === 'COMPLETED') {
      // Atomic: only process if paidAt is still unset — prevents double-upgrade when
      // the IPN handler already ran, or when two verify calls race (R-02 / SEC-P1-09).
      const upgraded = await PendingPayment.findOneAndUpdate(
        { orderTrackingId, userId: req.user.id, kind: { $ne: 'wallet' }, paidAt: null },
        { $set: { paidAt: new Date() } },
        { new: false }
      );
      if (upgraded && upgraded.targetPlan) {
        // We won the race — apply the upgrade.
        await User.findByIdAndUpdate(upgraded.userId, { plan: upgraded.targetPlan });
        await CreditService.setPlan(upgraded.userId, upgraded.targetPlan);
        res.json({ success: true, data: { status: 'completed', plan: upgraded.targetPlan } });
      } else {
        // Already upgraded by IPN or a concurrent verify — return success idempotently.
        res.json({ success: true, data: { status: 'completed', plan: pending.targetPlan } });
      }
    } else if (status === 'FAILED' || status === 'INVALID' || status === 'REVERSED') {
      res.json({ success: true, data: { status: 'failed' } });
    } else {
      // Return the raw status so the client can see what PesaPal is actually saying
      res.json({ success: true, data: { status: 'pending', rawStatus } });
    }
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/plan/invoices
 * Returns all payments (paid + pending) for the authenticated user.
 */
router.get('/invoices', authenticate, async (req: AuthRequest, res, next) => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, error: { message: 'Not authenticated' } });
      return;
    }

    const payments = await PendingPayment.find({ userId: req.user.id })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    const invoices = payments.map((p, i) => ({
      id: p._id.toString(),
      invoiceNumber: `INV-${String(payments.length - i).padStart(4, '0')}`,
      orderTrackingId: p.orderTrackingId,
      plan: p.targetPlan,
      amount: p.amount ?? 0,
      currency: p.currency ?? 'USD',
      status: p.paidAt ? 'paid' : 'pending',
      createdAt: p.createdAt,
      paidAt: p.paidAt ?? null
    }));

    res.json({ success: true, data: { invoices } });
  } catch (err) {
    next(err);
  }
});

export default router;
