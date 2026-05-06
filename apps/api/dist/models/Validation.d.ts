import { Document } from 'mongoose';
import { UserPlan } from '@ai-validator/shared/types';
interface ValidationDocument extends Document {
    userId: string;
    userPlan?: UserPlan;
    workspaceId?: string;
    fileName?: string;
    fileType?: string;
    language?: string;
    hash: string;
    validatorVersion: string;
    rulesHash?: string;
    mode: 'sync' | 'async';
    status: 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled';
    startedAt: Date;
    completedAt?: Date;
    latencyMs?: number;
    cacheHit: boolean;
    linesReviewed?: number;
    expiresAt?: Date;
    costEstimate?: number;
    summary: {
        issuesBySeverity: {
            critical: number;
            major: number;
            minor: number;
            info: number;
        };
        confidenceAvg?: number;
        sources?: string[];
    };
}
export declare const Validation: import("mongoose").Model<ValidationDocument, {}, {}, {}, Document<unknown, {}, ValidationDocument, {}, {}> & ValidationDocument & Required<{
    _id: unknown;
}> & {
    __v: number;
}, any>;
export {};
//# sourceMappingURL=Validation.d.ts.map