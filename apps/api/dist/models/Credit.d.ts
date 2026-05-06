import mongoose, { Document } from 'mongoose';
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
export declare const Credit: mongoose.Model<ICredit, {}, {}, {}, mongoose.Document<unknown, {}, ICredit, {}, {}> & ICredit & Required<{
    _id: unknown;
}> & {
    __v: number;
}, any>;
//# sourceMappingURL=Credit.d.ts.map