import { Validator, ValidatorInput, ValidatorContext, ValidatorResult } from '@ai-validator/validator-sdk';
import { UserPlan } from '@ai-validator/shared/types';
export { ValidatorResult };
export interface RunnerOptions {
    maxConcurrency?: number;
    timeout?: number;
    priorityMode?: boolean;
    layeredMode?: boolean;
    chunkedMode?: boolean;
    onProgress?: (progress: any) => void;
    userPlan?: UserPlan;
    sequential?: boolean;
}
export declare function runValidators(validators: Validator[], input: ValidatorInput, context: ValidatorContext, options?: RunnerOptions): Promise<ValidatorResult[]>;
//# sourceMappingURL=runner.d.ts.map