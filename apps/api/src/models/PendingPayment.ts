import { Schema, model, Document } from 'mongoose';
import { UserPlan } from '@ai-validator/shared/types';

export interface IPendingPayment extends Document {
  userId: string;
  // 'plan' = subscription upgrade (targetPlan set); 'wallet' = validation-wallet
  // top-up (amount is the display USD in cents, fulfilled via ValidationWalletService).
  kind: 'plan' | 'wallet';
  targetPlan?: UserPlan;
  // Which gateway this payment ran through. Defaults to 'pesapal' for back-compat
  // with rows written before Paddle was added. Set explicitly at checkout time so
  // the webhook/verify routes know which provider's API to call.
  provider: 'pesapal' | 'paddle';
  orderTrackingId: string;
  amount: number;
  currency: string;
  createdAt: Date;
  paidAt?: Date;
}

const pendingPaymentSchema = new Schema<IPendingPayment>(
  {
    userId: { type: String, required: true, index: true, ref: 'User' },
    kind: { type: String, enum: ['plan', 'wallet'], default: 'plan' },
    targetPlan: { type: String, enum: Object.values(UserPlan), required: false },
    provider: { type: String, enum: ['pesapal', 'paddle'], default: 'pesapal' },
    orderTrackingId: { type: String, required: true, unique: true, index: true },
    // DI-01: stored as integer cents to avoid IEEE 754 rounding on monetary values.
    // Writers must multiply by 100; readers divide by 100 for display.
    amount: { type: Number, required: true, validate: { validator: Number.isInteger, message: 'amount must be integer cents' } },
    currency: { type: String, default: 'USD' },
    paidAt: { type: Date }
  },
  {
    timestamps: { createdAt: true, updatedAt: false }
  }
);

// Auto-expire ABANDONED checkouts after 72 hours (DI-06).
// 24h was too short — PesaPal IPN delivery is not guaranteed within 24h.
// A late IPN after TTL expiry means the user paid but was never upgraded.
//
// partialFilterExpression is essential: this collection is also the source for
// /plan/invoices, so an unconditional TTL silently deleted every customer's
// payment history 3 days after purchase. Only unpaid (abandoned) rows expire;
// paid rows are permanent records.
//
// NOTE: to apply this change on an existing collection you must drop the old index:
//   db.pendingpayments.dropIndex("createdAt_1")
// Mongoose will recreate it at next startup with the new definition.
pendingPaymentSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: 259200, partialFilterExpression: { paidAt: null } }
);

export const PendingPayment = model<IPendingPayment>('PendingPayment', pendingPaymentSchema);
