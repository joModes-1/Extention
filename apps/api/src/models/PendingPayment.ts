import { Schema, model, Document } from 'mongoose';
import { UserPlan } from '@ai-validator/shared/types';

export interface IPendingPayment extends Document {
  userId: string;
  // 'plan' = subscription upgrade (targetPlan set); 'wallet' = validation-wallet
  // top-up (amount is the display USD in cents, fulfilled via ValidationWalletService).
  kind: 'plan' | 'wallet';
  targetPlan?: UserPlan;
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

// Auto-expire documents after 72 hours (DI-06).
// 24h was too short — PesaPal IPN delivery is not guaranteed within 24h.
// A late IPN after TTL expiry means the user paid but was never upgraded.
// NOTE: to apply this change on an existing collection you must drop the old index:
//   db.pendingpayments.dropIndex("createdAt_1")
// Mongoose will recreate it at next startup with the new TTL.
pendingPaymentSchema.index({ createdAt: 1 }, { expireAfterSeconds: 259200 });

export const PendingPayment = model<IPendingPayment>('PendingPayment', pendingPaymentSchema);
