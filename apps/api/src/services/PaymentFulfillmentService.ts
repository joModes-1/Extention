import { User } from '../models/User';
import { IPendingPayment } from '../models/PendingPayment';
import { PaddleSubscription } from '../models/PaddleSubscription';
import { CreditService } from './CreditService';
import { ValidationWalletService } from './ValidationWalletService';
import { TeamService } from './TeamService';
import { UserPlan } from '@ai-validator/shared/types';
import { logger } from '../config/logger';

/**
 * What happens once a payment is confirmed — shared by every provider's
 * webhook/verify path (PesaPal IPN, PesaPal verify, Paddle webhook, Paddle
 * verify) so plan-upgrade / wallet-topup / team-provisioning logic lives in
 * exactly one place regardless of which provider took the payment.
 *
 * Callers are responsible for the provider-specific status check AND the
 * atomic `findOneAndUpdate(..., paidAt: null, ...)` claim that prevents a
 * payment being fulfilled twice (two webhook deliveries, or webhook + verify
 * racing) — this only runs once that claim has already succeeded.
 */
export class PaymentFulfillmentService {
  /**
   * `paddleSub` is present only when this purchase used a Paddle CATALOG price
   * with a billing cycle — meaning paying it just created (or renewed) a real
   * recurring subscription. We record the mapping so a later subscription.*
   * webhook (cancellation, failed renewal — which references the subscription
   * id, not this transaction) can find its way back to this user.
   */
  static async fulfill(pending: IPendingPayment, paddleSub?: { subscriptionId: string; customerId: string }): Promise<void> {
    if (paddleSub && pending.targetPlan) {
      try {
        await PaddleSubscription.findOneAndUpdate(
          { paddleSubscriptionId: paddleSub.subscriptionId },
          { $set: { userId: pending.userId, paddleCustomerId: paddleSub.customerId, plan: pending.targetPlan, status: 'active' } },
          { upsert: true }
        );
      } catch (err) {
        logger.error('Failed to record Paddle subscription mapping', { userId: pending.userId, subscriptionId: paddleSub.subscriptionId, error: err });
      }
    }

    if (pending.kind === 'wallet') {
      // Validation-wallet top-up: fund real budget = paid / markup (done in service).
      await ValidationWalletService.topUp(pending.userId, pending.amount / 100);
      logger.info('Validation wallet topped up', { userId: pending.userId, amountUsd: pending.amount / 100, provider: pending.provider });
      return;
    }

    if (!pending.targetPlan) return;

    await User.findByIdAndUpdate(pending.userId, { plan: pending.targetPlan });
    await CreditService.setPlan(pending.userId, pending.targetPlan);
    logger.info('Plan upgraded', { userId: pending.userId, plan: pending.targetPlan, provider: pending.provider });

    // TEAM is a shared subscription — provision the buyer's team so they can
    // start inviting immediately. Best-effort: a failure here must not undo
    // the paid upgrade above.
    if (pending.targetPlan === UserPlan.TEAM) {
      try {
        const buyer = await User.findById(pending.userId).select('email').lean();
        if (buyer?.email && !(await TeamService.getTeamForUser(String(pending.userId)))) {
          await TeamService.createTeam(String(pending.userId), buyer.email, `${buyer.email.split('@')[0]}'s team`);
          logger.info('Team provisioned after payment', { userId: pending.userId });
        }
      } catch (teamErr) {
        logger.error('Team provisioning after payment failed', { userId: pending.userId, error: teamErr });
      }
    }
  }

  /**
   * A real Paddle recurring subscription was cancelled or its renewal charge
   * failed (subscription.canceled / subscription.past_due webhook). Revert the
   * user to Free — the subscription that was paying for their plan no longer is.
   */
  static async handleSubscriptionEnded(paddleSubscriptionId: string, status: 'canceled' | 'past_due' | 'paused'): Promise<void> {
    const sub = await PaddleSubscription.findOneAndUpdate(
      { paddleSubscriptionId },
      { $set: { status } },
      { new: true }
    );
    if (!sub) {
      logger.warn('Paddle subscription-ended event for unknown subscription', { paddleSubscriptionId, status });
      return;
    }
    await User.findByIdAndUpdate(sub.userId, { plan: UserPlan.FREE });
    await CreditService.setPlan(sub.userId, UserPlan.FREE);
    logger.info('User reverted to Free after Paddle subscription ended', { userId: sub.userId, paddleSubscriptionId, status });

    // TEAM is a shared subscription: the seats it was paying for must go too,
    // otherwise every member keeps the paid plan after the payer cancels.
    if (sub.plan === UserPlan.TEAM) {
      try {
        await TeamService.revertTeamToFree(String(sub.userId));
      } catch (teamErr) {
        logger.error('Failed to revert team members after subscription ended', { userId: sub.userId, error: teamErr });
      }
    }
  }

  /**
   * The subscription is alive again — Paddle's dunning recovered the payment, or
   * a paused subscription resumed (subscription.activated / subscription.resumed).
   * Restore the plan it pays for. Without this, any downgrade was one-way: the
   * customer would keep being billed while stuck on Free.
   */
  static async handleSubscriptionRestored(paddleSubscriptionId: string): Promise<void> {
    const sub = await PaddleSubscription.findOneAndUpdate(
      { paddleSubscriptionId },
      { $set: { status: 'active' } },
      { new: true }
    );
    if (!sub) {
      // Normal for the very first subscription.activated, which can arrive before
      // fulfillment has recorded the mapping. The purchase path sets the plan.
      logger.info('Paddle subscription-restored event for unmapped subscription', { paddleSubscriptionId });
      return;
    }
    await User.findByIdAndUpdate(sub.userId, { plan: sub.plan });
    await CreditService.setPlan(sub.userId, sub.plan);
    logger.info('User plan restored after Paddle subscription became active', { userId: sub.userId, paddleSubscriptionId, plan: sub.plan });

    if (sub.plan === UserPlan.TEAM) {
      try {
        await TeamService.restoreTeamPlan(String(sub.userId));
      } catch (teamErr) {
        logger.error('Failed to restore team members after subscription resumed', { userId: sub.userId, error: teamErr });
      }
    }
  }
}
