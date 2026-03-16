import { Document } from 'mongoose';
interface FeedbackDocument extends Document {
    userId: string;
    validationId: string;
    issueId: string;
    accepted: boolean;
    rating?: number;
    comment?: string;
    timestamp: Date;
}
export declare const Feedback: import("mongoose").Model<FeedbackDocument, {}, {}, {}, Document<unknown, {}, FeedbackDocument, {}, {}> & FeedbackDocument & Required<{
    _id: unknown;
}> & {
    __v: number;
}, any>;
export {};
//# sourceMappingURL=Feedback.d.ts.map