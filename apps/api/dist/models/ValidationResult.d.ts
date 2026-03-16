import { Document } from 'mongoose';
import { Severity } from '@ai-validator/shared/types';
interface ValidationResultDocument extends Document {
    validationId: string;
    issueId: string;
    source: string;
    type: string;
    severity: Severity;
    confidence: number;
    message: string;
    ruleId?: string;
    range: {
        startLine: number;
        startCol: number;
        endLine: number;
        endCol: number;
    };
    suggestedFix?: {
        description: string;
        replacement: string;
        range: {
            startLine: number;
            startCol: number;
            endLine: number;
            endCol: number;
        };
    };
    docsUrl?: string;
    metadata?: Record<string, any>;
    tags?: string[];
}
export declare const ValidationResult: import("mongoose").Model<ValidationResultDocument, {}, {}, {}, Document<unknown, {}, ValidationResultDocument, {}, {}> & ValidationResultDocument & Required<{
    _id: unknown;
}> & {
    __v: number;
}, any>;
export {};
//# sourceMappingURL=ValidationResult.d.ts.map