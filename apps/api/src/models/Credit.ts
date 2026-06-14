import mongoose, { Schema, Document } from 'mongoose';
import { UserPlan } from '@ai-validator/shared/types';

export type PlanType = `${UserPlan}`;

export interface ICredit extends Document {
  userId: string;
  creditBalance: number;
  planType: PlanType;
  totalUsed: number;
  validationsThisMonth: number;
  monthAnchor: Date;
  createdAt: Date;
  updatedAt: Date;
}

const PLAN_VALUES = Object.values(UserPlan);

const CreditSchema: Schema = new Schema({
  userId: { type: String, required: true, unique: true, ref: 'User' },
  creditBalance: { type: Number, required: true, default: 100000 },
  planType: { type: String, enum: PLAN_VALUES, default: UserPlan.FREE },
  totalUsed: { type: Number, default: 0 },
  validationsThisMonth: { type: Number, default: 0 },
  monthAnchor: { type: Date, default: () => new Date() }
}, {
  timestamps: true
});

CreditSchema.index({ planType: 1, creditBalance: 1 });

export const Credit = mongoose.model<ICredit>('Credit', CreditSchema);
