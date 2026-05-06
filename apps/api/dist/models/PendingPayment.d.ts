import { Document } from 'mongoose';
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
export declare const PendingPayment: import("mongoose").Model<IPendingPayment, {}, {}, {}, Document<unknown, {}, IPendingPayment, {}, {}> & IPendingPayment & Required<{
    _id: unknown;
}> & {
    __v: number;
}, any>;
//# sourceMappingURL=PendingPayment.d.ts.map