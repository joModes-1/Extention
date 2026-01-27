import { Validator, ValidatorInput, ValidatorContext, ValidatorResult } from '@ai-validator/validator-sdk';
export interface RunnerOptions {
    maxConcurrency?: number;
    timeout?: number;
    priorityMode?: boolean;
}
export declare function runValidators(validators: Validator[], input: ValidatorInput, context: ValidatorContext, options?: RunnerOptions): Promise<ValidatorResult[]>;
//# sourceMappingURL=runner.d.ts.map