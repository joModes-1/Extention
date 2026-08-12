import { Router, type Request, type Response } from 'express';
import { PaddleService } from '../services/PaddleService';
import { PaymentFulfillmentService } from '../services/PaymentFulfillmentService';
import { PendingPayment } from '../models/PendingPayment';
import { logger } from '../config/logger';

const router: ReturnType<typeof Router> = Router();

// Only a genuine END of the subscription downgrades the user.
//
// `past_due` deliberately does NOT appear here: Paddle sets it the moment one
// renewal charge fails, then keeps retrying (dunning) for days. Downgrading on
// it dropped paying customers to Free mid-cycle over a temporary card decline,
// and nothing ever put them back. `paused` likewise ends billing but is
// reversible via subscription.resumed.
const SUBSCRIPTION_ENDED_EVENTS: Record<string, 'canceled' | 'past_due' | 'paused'> = {
  'subscription.canceled': 'canceled',
  'subscription.paused': 'paused'
};

// The way back UP. Without these, any downgrade was permanent: a recovered
// payment or a resumed subscription left the customer paying for a plan we had
// already taken away.
const SUBSCRIPTION_RESTORED_EVENTS = new Set(['subscription.activated', 'subscription.resumed']);

/**
 * POST /api/v1/payments/paddle/webhook
 * Paddle fires this on every transaction AND subscription status change.
 * Mounted with express.raw() in server.ts (BEFORE the global json() parser) so
 * the exact bytes Paddle signed are available for HMAC verification —
 * re-serializing JSON before verifying breaks the signature (same reasoning
 * as the GitHub webhook route).
 */
router.post('/webhook', async (req: Request, res: Response) => {
  // Always acknowledge quickly so Paddle doesn't retry-storm us; verify first,
  // but don't make Paddle wait on our downstream DB/plan-upgrade work.
  const rawBody: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));
  const signature = req.header('Paddle-Signature');
  const secret = process.env.PADDLE_WEBHOOK_SECRET || '';

  if (!PaddleService.verifyWebhookSignature(rawBody, signature, secret)) {
    logger.error('Paddle webhook signature verification failed');
    res.status(401).json({ success: false, error: { message: 'Invalid signature' } });
    return;
  }

  res.status(200).json({ received: true });

  let event: any;
  try {
    event = JSON.parse(rawBody.toString('utf8'));
  } catch {
    logger.error('Paddle webhook: unparseable body after signature check');
    return;
  }

  const eventType = String(event?.event_type || '');
  logger.info('Paddle webhook received', { eventType });

  // ── Subscription lifecycle: cancellation or a failed/paused renewal.
  // For these event types `data.id` IS the subscription id (sub_...), not a
  // transaction id. Downgrades the mapped user back to Free.
  const endedStatus = SUBSCRIPTION_ENDED_EVENTS[eventType];
  if (endedStatus) {
    const subscriptionId = event?.data?.id;
    if (!subscriptionId) return;
    try {
      await PaymentFulfillmentService.handleSubscriptionEnded(subscriptionId, endedStatus);
    } catch (err) {
      logger.error('Paddle subscription-ended processing error', { subscriptionId, eventType, error: err });
    }
    return;
  }

  // ── Subscription came back to life (dunning recovered, or un-paused).
  if (SUBSCRIPTION_RESTORED_EVENTS.has(eventType)) {
    const subscriptionId = event?.data?.id;
    if (!subscriptionId) return;
    try {
      await PaymentFulfillmentService.handleSubscriptionRestored(subscriptionId);
    } catch (err) {
      logger.error('Paddle subscription-restored processing error', { subscriptionId, eventType, error: err });
    }
    return;
  }

  // ── A renewal that failed and exhausted Paddle's retries is reported as a
  // past-due TRANSACTION. This is the safe point to downgrade — unlike
  // subscription.past_due, which fires on the very first decline.
  if (eventType === 'transaction.past_due') {
    const subscriptionId = event?.data?.subscription_id;
    if (!subscriptionId) return;
    logger.warn('Paddle renewal past due', { subscriptionId });
    return; // status recorded by Paddle; we wait for subscription.canceled to downgrade
  }

  // ── Transaction settled — the original one-off purchase (Pro/Team upgrade,
  // wallet top-up) OR a subscription's automatic monthly renewal. Renewals
  // have no PendingPayment row (we only create one at initial checkout), so
  // the atomic claim below naturally no-ops for them — correct: the user is
  // already on the plan, nothing to (re)fulfill.
  if (eventType !== 'transaction.completed' && eventType !== 'transaction.paid') return;

  const transactionId = event?.data?.id;
  if (!transactionId) return;

  try {
    // Defense in depth: don't trust the event payload alone — re-fetch status.
    const { status, subscriptionId, customerId } = await PaddleService.getTransaction(transactionId);
    if (PaddleService.normalizeStatus(status) !== 'COMPLETED') return;

    // Atomic claim — only one of {webhook, verify, concurrent webhook delivery} fulfills.
    const pending = await PendingPayment.findOneAndUpdate(
      { orderTrackingId: transactionId, provider: 'paddle', paidAt: null },
      { $set: { paidAt: new Date() } },
      { new: false }
    );
    if (!pending) return; // not found (e.g. a renewal) or already fulfilled — idempotent no-op

    await PaymentFulfillmentService.fulfill(
      pending,
      subscriptionId && customerId ? { subscriptionId, customerId } : undefined
    );
  } catch (err) {
    logger.error('Paddle webhook processing error', { transactionId, error: err });
  }
});

export default router;
