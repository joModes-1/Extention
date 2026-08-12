import { Schema, model, Document } from 'mongoose';
import { UserPlan } from '@ai-validator/shared/types';

/**
 * Maps a real Paddle recurring subscription back to our user. Populated once,
 * at initial-purchase fulfillment time (see PaymentFulfillmentService), from
 * the transaction's `subscription_id` — the original checkout only ever
 * created a one-off transaction record (PendingPayment) keyed by transaction
 * id, but subscription.* lifecycle events (cancellation, failed renewal) key
 * on the SUBSCRIPTION id instead, which has no PendingPayment row of its own.
 */
export interface IPaddleSubscription extends Document {
  userId: string;
  paddleCustomerId: string;
  paddleSubscriptionId: string;
  plan: UserPlan;
  status: 'active' | 'canceled' | 'past_due' | 'paused';
  createdAt: Date;
  updatedAt: Date;
}

const schema = new Schema<IPaddleSubscription>(
  {
    userId: { type: String, required: true, index: true, ref: 'User' },
    paddleCustomerId: { type: String, required: true },
    paddleSubscriptionId: { type: String, required: true, unique: true, index: true },
    plan: { type: String, enum: Object.values(UserPlan), required: true },
    status: { type: String, enum: ['active', 'canceled', 'past_due', 'paused'], default: 'active' }
  },
  { timestamps: true }
);

export const PaddleSubscription = model<IPaddleSubscription>('PaddleSubscription', schema);
