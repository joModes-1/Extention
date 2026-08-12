import { Router, type Request, type Response } from 'express';
import crypto from 'crypto';
import { authenticate, AuthRequest } from '../middleware/auth';
import { CreditService } from '../services/CreditService';
import { User } from '../models/User';
import { PendingPayment } from '../models/PendingPayment';
import { PesaPalService } from '../services/PesaPalService';
import { ValidationWalletService } from '../services/ValidationWalletService';
import { TeamService } from '../services/TeamService';
import { PaymentGatewayService } from '../services/PaymentGatewayService';
import { PaymentFulfillmentService } from '../services/PaymentFulfillmentService';
import { PlatformSettingsService } from '../services/PlatformSettingsService';
import { PaddleService } from '../services/PaddleService';
import { PaddleSubscription } from '../models/PaddleSubscription';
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

// When set, Pro's price is read LIVE from this Paddle catalog price on every
// call (short-cached in PaddleService) instead of the static PLAN_CONFIG
// value — change the amount in Paddle's dashboard and it shows up everywhere
// (list, /me, and what's actually charged) with no code change. Paying this
// price also creates a real recurring subscription (it has a billing cycle).
const PADDLE_PRICE_ID_PRO = process.env.PADDLE_PRICE_ID_PRO || '';
const PADDLE_PRICE_ID_TEAM = process.env.PADDLE_PRICE_ID_TEAM || '';

// Which Paddle catalog price backs each paid plan. A plan WITHOUT an entry here
// falls back to an inline, one-time charge — which for a plan advertised as
// "/ month" means the customer pays once and keeps it forever (for TEAM, that
// is 5 seats for a single $8 payment). Configure a catalog price per paid plan.
const PADDLE_PLAN_PRICE_IDS: Partial<Record<UserPlan, string>> = {
  [UserPlan.PRO]: PADDLE_PRICE_ID_PRO,
  [UserPlan.TEAM]: PADDLE_PRICE_ID_TEAM
};

function formatPrice(amount: number, currency: string, recurring: boolean): string {
  const money = new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount);
  // Don't hardcode "/ month" — a one-time Paddle price would have been advertised
  // as a subscription.
  return recurring ? `${money} / month` : money;
}

/**
 * The price to show/charge for a plan. Pro mirrors the live Paddle catalog
 * price when PADDLE_PRICE_ID_PRO is configured; every other plan uses the
 * static config.
 *
 * `strict` matters for money: on a display surface (/list, /me) a stale static
 * price is better than an error page, but at CHECKOUT time falling back is a
 * real mischarge — in catalog mode Paddle charges the catalog price and ignores
 * the amount we pass, so showing $8 while Paddle bills $20 is possible. Callers
 * that are about to take money pass strict:true and get a thrown error instead.
 */
async function getDynamicPlanPrice(
  plan: UserPlan,
  strict = false
): Promise<{ amountUsd: number; currency: string; label: string; recurring: boolean }> {
  const staticInfo = PLAN_CONFIG[plan];
  const catalogPriceId = PADDLE_PLAN_PRICE_IDS[plan];
  if (catalogPriceId) {
    try {
      const live = await PaddleService.getPrice(catalogPriceId);
      return {
        amountUsd: live.amountUsd,
        currency: live.currency,
        label: formatPrice(live.amountUsd, live.currency, live.recurring),
        recurring: live.recurring
      };
    } catch (err) {
      logger.error('Failed to fetch live Paddle price', { plan, error: (err as Error)?.message, strict });
      if (strict) throw new Error('PRICE_UNAVAILABLE');
    }
  }
  return {
    amountUsd: staticInfo.priceUsd || 0,
    currency: PLAN_CURRENCY,
    label: staticInfo.priceLabel,
    recurring: true
  };
}

/**
 * GET /api/v1/plan/list
 */
router.get('/list', async (_req, res, next) => {
  try {
    const plans = await Promise.all(
      PUBLIC_PLANS.map(async (id) => {
        const info = PLAN_CONFIG[id];
        const { amountUsd, label } = await getDynamicPlanPrice(id);
        return {
          id: info.id,
          name: info.name,
          priceUsd: info.priceUsd === null ? null : amountUsd,
          priceLabel: info.priceUsd === null ? info.priceLabel : label,
          description: info.description,
          features: info.features,
          cta: info.cta,
          limits: {
            validationsPerMonth: info.limits.validationsPerMonth,
            rpm: info.limits.rpm
          }
        };
      })
    );
    res.json({ success: true, data: { plans } });
  } catch (err) {
    next(err);
  }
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
    const { amountUsd, label } = await getDynamicPlanPrice(plan);

    res.json({
      success: true,
      data: {
        plan: planInfo.id,
        planName: planInfo.name,
        priceUsd: planInfo.priceUsd === null ? null : amountUsd,
        priceLabel: planInfo.priceUsd === null ? planInfo.priceLabel : label,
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
 * GET /api/v1/plan/payment-providers
 * Which payment providers are currently enabled (admin-configured). Public —
 * not sensitive, just lets a client show the right checkout option(s).
 */
router.get('/payment-providers', async (_req, res, next) => {
  try {
    const enabled = await PlatformSettingsService.getEnabledProviders();
    res.json({ success: true, data: { enabled } });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/v1/plan/upgrade
 * Initiates a payment for the requested plan via whichever provider is active
 * (PesaPal and/or Paddle — see PaymentGatewayService). Optional body.provider
 * picks one explicitly when both are enabled; otherwise Paddle is preferred.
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

    // TEAM is self-serve ($8, shared subscription — see TeamService). Only
    // ENTERPRISE still routes to sales.
    if (target === UserPlan.ENTERPRISE) {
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
      // Cancel the real recurring subscription FIRST. Skipping this used to leave
      // Paddle billing the customer every month forever while our DB said Free —
      // and the renewal webhook then no-ops (no PendingPayment row), so they'd pay
      // indefinitely for a plan they no longer have.
      const sub = await PaddleSubscription.findOne({ userId: req.user.id, status: 'active' });
      if (sub) {
        try {
          await PaddleService.cancelSubscription(sub.paddleSubscriptionId, 'next_billing_period');
          logger.info('Paddle subscription cancellation scheduled', {
            userId: req.user.id,
            paddleSubscriptionId: sub.paddleSubscriptionId
          });
        } catch (cancelErr) {
          // Do NOT flip them to Free — that would hide an active, still-billing
          // subscription behind a Free label.
          logger.error('Failed to cancel Paddle subscription on downgrade', {
            userId: req.user.id,
            paddleSubscriptionId: sub.paddleSubscriptionId,
            error: (cancelErr as Error)?.message
          });
          res.status(502).json({
            success: false,
            error: { message: 'Could not cancel your subscription with the payment provider. Please try again or contact support — you have not been downgraded.' }
          });
          return;
        }
        // Paddle cancels at period end; subscription.canceled then drives the actual
        // downgrade (PaymentFulfillmentService.handleSubscriptionEnded), so the user
        // keeps what they already paid for until the period ends.
        res.json({
          success: true,
          data: {
            status: 'cancellation-scheduled',
            plan: req.user.plan,
            message: 'Your subscription will not renew. You keep your current plan until the end of the billing period.'
          }
        });
        return;
      }

      // No live subscription (PesaPal, a one-time inline charge, or already cancelled)
      // — nothing to cancel, so downgrade immediately.
      await User.findByIdAndUpdate(req.user.id, { plan: UserPlan.FREE });
      await CreditService.setPlan(req.user.id, UserPlan.FREE);
      res.json({ success: true, data: { status: 'active', plan: UserPlan.FREE } });
      return;
    }

    if (!PLAN_PRICES[target]) {
      res.status(400).json({ success: false, error: { message: 'Plan transition not supported' } });
      return;
    }
    // Live amount — for Pro this mirrors whatever is currently set in Paddle, so
    // what's charged always matches what /list and /me just showed. strict:true —
    // we refuse to take money against a possibly-stale price rather than bill an
    // amount that disagrees with the customer's card statement.
    let price: number;
    let priceCurrency: string;
    try {
      const live = await getDynamicPlanPrice(target, true);
      price = live.amountUsd;
      priceCurrency = live.currency;
    } catch {
      res.status(503).json({
        success: false,
        error: { message: 'Pricing is temporarily unavailable. Please try again in a moment.' }
      });
      return;
    }

    const firstName = String(req.body?.firstName || req.user.email.split('@')[0]).trim();
    const lastName = String(req.body?.lastName || '').trim();
    const phone = String(req.body?.phone || '').trim();
    const card = req.body?.card ?? null;

    const reference = crypto.randomBytes(12).toString('hex');
    const dashboardOrigin = process.env.DASHBOARD_URL || 'http://localhost:3001';

    const requestedProvider = typeof req.body?.provider === 'string' ? req.body.provider : undefined;
    const provider = await PaymentGatewayService.resolveProvider(requestedProvider);

    // Pro via Paddle uses the real catalog price (priceId) when configured —
    // that's what makes it an actual recurring subscription rather than a
    // one-time inline charge. Every other plan/provider combination is
    // unaffected and keeps charging the (dynamic) amount directly.
    const paddlePriceId = provider === 'paddle' ? PADDLE_PLAN_PRICE_IDS[target] || undefined : undefined;

    // Loudly flag the revenue leak rather than letting it pass silently: without a
    // catalog price there is no subscription, so this charge never recurs even
    // though the plan is sold as monthly, and no subscription.* webhook can ever
    // revoke it.
    if (!paddlePriceId && PLAN_CONFIG[target]?.priceLabel?.includes('/ month')) {
      logger.warn('Selling a monthly plan as a NON-recurring one-time charge — no catalog price configured', {
        plan: target,
        provider,
        hint: `Set PADDLE_PRICE_ID_${String(target).toUpperCase()} to a Paddle price with a billing cycle.`
      });
    }

    // A non-USD catalog price can only be honoured by the provider that owns it.
    // PesaPal would otherwise be handed the raw number with a USD label attached.
    if (priceCurrency !== PLAN_CURRENCY && !paddlePriceId) {
      logger.error('Plan price currency cannot be honoured by the resolved provider', { target, provider, priceCurrency });
      res.status(503).json({
        success: false,
        error: { message: 'This plan cannot be purchased through the current payment provider. Please contact support.' }
      });
      return;
    }

    const { orderTrackingId, paymentUrl } = await PaymentGatewayService.startCheckout(provider, {
      reference,
      amount: price,
      currency: priceCurrency,
      description: `AI Validator – ${target} plan`,
      email: req.user.email,
      firstName,
      lastName,
      phone,
      card,
      redirectUrl: `${dashboardOrigin}/payment-callback`,
      // Paddle has no hosted checkout page: it appends ?_ptxn=<id> to this URL and
      // WE must serve a page there that opens the Paddle.js overlay (see the
      // dashboard's /checkout route). It then forwards to /payment-callback.
      // Must be query-string-free — Paddle concatenates naively.
      paddleRedirectUrl: `${dashboardOrigin}/checkout`,
      paddlePriceId
    });

    // Persist so the webhook/verify routes can find this payment
    await PendingPayment.create({
      userId: req.user.id,
      kind: 'plan',
      targetPlan: target,
      provider,
      orderTrackingId,
      amount: Math.round(price * 100), // DI-01: store as integer cents
      currency: priceCurrency
    });

    logger.info('Checkout initiated', { userId: req.user.id, plan: target, orderTrackingId, provider });

    res.json({ success: true, data: { orderTrackingId, paymentUrl, provider } });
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

      await PaymentFulfillmentService.fulfill(pending);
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
      res.json({ success: true, data: { status: 'completed', kind: pending.kind, plan: pending.targetPlan ?? null } });
      return;
    }

    // Check live status from whichever provider this payment ran through.
    const { status, rawStatus } = await PaymentGatewayService.getStatus(pending.provider, orderTrackingId);
    logger.info('Payment verify status', { orderTrackingId, provider: pending.provider, rawStatus, status, userId: req.user.id });

    if (status === 'COMPLETED') {
      // Atomic: only process if paidAt is still unset — prevents double-upgrade when
      // the webhook already ran, or when two verify calls race (R-02 / SEC-P1-09).
      // Wallet top-ups are claimed here too: this endpoint is where BOTH providers
      // land the user back, and previously wallet rows were excluded — so the page
      // reported "completed" while the balance was never credited.
      const upgraded = await PendingPayment.findOneAndUpdate(
        { orderTrackingId, userId: req.user.id, paidAt: null },
        { $set: { paidAt: new Date() } },
        { new: false }
      );
      if (upgraded && upgraded.kind === 'wallet') {
        await PaymentFulfillmentService.fulfill(upgraded);
        res.json({ success: true, data: { status: 'completed', kind: 'wallet' } });
      } else if (upgraded && upgraded.targetPlan) {
        // If this used a real Paddle catalog price, capture the subscription
        // mapping so a later cancellation/failed-renewal webhook can find the user.
        let paddleSub: { subscriptionId: string; customerId: string } | undefined;
        if (upgraded.provider === 'paddle') {
          try {
            const txn = await PaddleService.getTransaction(orderTrackingId);
            if (txn.subscriptionId && txn.customerId) paddleSub = { subscriptionId: txn.subscriptionId, customerId: txn.customerId };
          } catch { /* non-fatal — subscription mapping just won't be recorded */ }
        }
        // We won the race — apply the upgrade (+ team provisioning) via the shared path.
        await PaymentFulfillmentService.fulfill(upgraded, paddleSub);
        res.json({ success: true, data: { status: 'completed', plan: upgraded.targetPlan } });
      } else {
        // Already fulfilled by the webhook or a concurrent verify — return success idempotently.
        res.json({ success: true, data: { status: 'completed', kind: pending.kind, plan: pending.targetPlan ?? null } });
      }
    } else if (status === 'FAILED') {
      res.json({ success: true, data: { status: 'failed' } });
    } else {
      // Return the raw status so the client can see what the provider is actually saying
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

    const invoices = payments.map((p) => {
      const created = p.createdAt ? new Date(p.createdAt) : new Date();
      const yyyymm = `${created.getUTCFullYear()}${String(created.getUTCMonth() + 1).padStart(2, '0')}`;
      return {
        id: p._id.toString(),
        // Derived from immutable fields, not list position. The old
        // `payments.length - i` scheme renumbered every past invoice whenever a
        // new payment was made, and dropped anything past the 100-row limit.
        invoiceNumber: `INV-${yyyymm}-${p._id.toString().slice(-6).toUpperCase()}`,
        orderTrackingId: p.orderTrackingId,
        // Wallet top-ups have no targetPlan — label them rather than showing blank.
        plan: p.kind === 'wallet' ? 'Credit top-up' : p.targetPlan,
        // Stored as integer cents (see PendingPayment.amount); convert for display.
        amount: (p.amount ?? 0) / 100,
        currency: p.currency ?? 'USD',
        status: p.paidAt ? 'paid' : 'pending',
        createdAt: p.createdAt,
        paidAt: p.paidAt ?? null
      };
    });

    res.json({ success: true, data: { invoices } });
  } catch (err) {
    next(err);
  }
});

export default router;
