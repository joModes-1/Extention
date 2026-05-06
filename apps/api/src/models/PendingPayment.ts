import { Schema, model, Document } from 'mongoose';
import { UserPlan } from '@ai-validator/shared/types';

export interface IPendingPayment extends Document {
  userId: string;
  targetPlan: UserPlan;
  orderTrackingId: string;
  amount: number;
  currency: string;
  createdAt: Date;
  paidAt?: Date;
}

const pendingPaymentSchema = new Schema<IPendingPayment>(
  {
    userId: { type: String, required: true, index: true },
    targetPlan: { type: String, enum: Object.values(UserPlan), required: true },
    orderTrackingId: { type: String, required: true, unique: true, index: true },
    amount: { type: Number, required: true },
    currency: { type: String, default: 'USD' },
    paidAt: { type: Date }
  },
  {
    timestamps: { createdAt: true, updatedAt: false }
  }
);

// Auto-expire documents after 24 hours
pendingPaymentSchema.index({ createdAt: 1 }, { expireAfterSeconds: 86400 });

export const PendingPayment = model<IPendingPayment>('PendingPayment', pendingPaymentSchema);
