import { Validator } from '@ai-validator/validator-sdk';
declare class ValidatorManager {
    private static instance;
    private validators;
    private isInitialized;
    private constructor();
    static getInstance(): ValidatorManager;
    initialize(): Promise<void>;
    getValidators(): Validator[];
}
export declare const validatorManager: ValidatorManager;
export {};
//# sourceMappingURL=manager.d.ts.map