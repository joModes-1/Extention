import { ValidationResult, ValidatorType, UserPlan } from '@ai-validator/shared/types';
export interface OrchestrationOptions {
    content: string;
    fileName?: string;
    fileType?: string;
    language?: string;
    validatorType?: ValidatorType;
    userId: string;
    userPlan: UserPlan;
    mode: 'sync' | 'async';
    preferences?: any;
    selectionRanges?: Array<{
        start: number;
        end: number;
    }>;
}
export declare function orchestrateValidation(options: OrchestrationOptions): Promise<ValidationResult>;
//# sourceMappingURL=index.d.ts.map