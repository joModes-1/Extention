import { Router } from 'express';
import crypto from 'crypto';
import { authenticate, AuthRequest } from '../middleware/auth';
import { ValidationWalletService } from '../services/ValidationWalletService';
import { PesaPalService } from '../services/PesaPalService';
import { PendingPayment } from '../models/PendingPayment';
import { logger } from '../config/logger';

const router: ReturnType<typeof Router> = Router();

// Custom top-up range, in display dollars.
const MIN_TOPUP_USD = 2;
const MAX_TOPUP_USD = ValidationWalletService.MAX_TOPUP_DISPLAY_USD; // 8

/**
 * Deep-validation dollar wallet. Balances are display dollars (real provider
 * budget × markup); the deduct endpoint takes the REAL OpenRouter dollars a
 * scan spent and applies the markup internally. Top-up reuses the same PesaPal
 * credentials as plan upgrades, funding real budget = paid / markup.
 */

// Current balance (display dollars).
router.get('/', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const balance = await ValidationWalletService.balance(req.user!.id);
    res.json({ success: true, data: balance });
  } catch (err) {
    next(err);
  }
});

// Deduct the real OpenRouter spend of a completed scan (or scan pass).
// Body: { realUsd: number } — the true provider dollars for this run.
router.post('/deduct', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const realUsd = Number(req.body?.realUsd);
    if (!Number.isFinite(realUsd) || realUsd < 0) {
      return res.status(400).json({ success: false, error: { message: 'realUsd must be a non-negative number' } });
    }
    const result = await ValidationWalletService.deductRealSpend(req.user!.id, realUsd);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
});

// Start a custom top-up ($2–$8). Returns a PesaPal payment URL. Fulfillment
// happens on the shared IPN (kind: 'wallet') and/or via /topup/verify polling.
router.post('/topup', authenticate, async (req: AuthRequest, res, next) => {
  try {
    if (!req.user) return res.status(401).json({ success: false, error: { message: 'Not authenticated' } });

    const amount = Math.round((Number(req.body?.amount) || 0) * 100) / 100; // display USD
    if (!Number.isFinite(amount) || amount < MIN_TOPUP_USD || amount > MAX_TOPUP_USD) {
      return res.status(400).json({ success: false, error: { message: `Amount must be between $${MIN_TOPUP_USD} and $${MAX_TOPUP_USD}.` } });
    }

    const firstName = String(req.body?.firstName || req.user.email.split('@')[0]).trim();
    const reference = crypto.randomBytes(12).toString('hex');
    const dashboardOrigin = process.env.DASHBOARD_URL || 'http://localhost:3002';

    const checkout = await PesaPalService.checkout({
      reference,
      amount,
      currency: 'USD',
      description: `Villa validation credit – $${amount.toFixed(2)}`,
      email: req.user.email,
      firstName,
      lastName: String(req.body?.lastName || '').trim(),
      phone: String(req.body?.phone || '').trim(),
      card: req.body?.card ?? null,
      redirectUrl: `${dashboardOrigin}/payment-callback?kind=wallet`
    });

    const paymentUrl = `https://pay.pesapal.com/iframe/PesapalIframe3/Index?OrderTrackingId=${checkout.orderTrackingId}`;

    await PendingPayment.create({
      userId: req.user.id,
      kind: 'wallet',
      orderTrackingId: checkout.orderTrackingId,
      amount: Math.round(amount * 100), // integer cents (display USD)
      currency: 'USD'
    });

    logger.info('Validation wallet top-up initiated', { userId: req.user.id, amount, orderTrackingId: checkout.orderTrackingId });
    res.json({ success: true, data: { orderTrackingId: checkout.orderTrackingId, paymentUrl, amount } });
  } catch (err) {
    next(err);
  }
});

// Poll after returning from PesaPal. Confirms status and tops up idempotently
// (in case the IPN hasn't landed yet). Returns the updated balance.
router.get('/topup/verify/:orderTrackingId', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const orderTrackingId = String(req.params.orderTrackingId || '');
    if (!orderTrackingId) return res.status(400).json({ success: false, error: { message: 'orderTrackingId required' } });

    const token = await PesaPalService.getToken();
    const status = await PesaPalService.getTransactionStatus(token, orderTrackingId);

    if (status === 'COMPLETED') {
      // Atomic claim — only one of {IPN, verify, concurrent verify} funds the wallet.
      const pending = await PendingPayment.findOneAndUpdate(
        { orderTrackingId, kind: 'wallet', userId: req.user!.id, paidAt: null },
        { $set: { paidAt: new Date() } },
        { new: false }
      );
      if (pending) {
        await ValidationWalletService.topUp(pending.userId, pending.amount / 100);
        logger.info('Validation wallet topped up via verify', { userId: pending.userId, amountUsd: pending.amount / 100 });
      }
    }

    const balance = await ValidationWalletService.balance(req.user!.id);
    res.json({ success: true, data: { status, ...balance } });
  } catch (err) {
    next(err);
  }
});

export default router;
