import { ValidatorPlugin, ValidationInput, ValidationResult, ValidationOptions, ValidatorLifecycle, ValidatorCapabilities, ValidationIssue, ValidationMetrics } from './types';
/**
 * Base class for all validator plugins
 */
export declare abstract class BaseValidator implements ValidatorLifecycle {
    protected plugin: ValidatorPlugin;
    protected initialized: boolean;
    protected config: Record<string, any>;
    constructor(plugin: ValidatorPlugin, config?: Record<string, any>);
    /**
     * Initialize the validator
     */
    initialize(): Promise<void>;
    /**
     * Abstract method to be implemented by subclasses
     */
    protected abstract onInitialize(): Promise<void>;
    /**
     * Validate content
     */
    validate(input: ValidationInput): Promise<ValidationResult>;
    /**
     * Abstract method for actual validation logic
     */
    protected abstract performValidation(input: ValidationInput): Promise<ValidationIssue[]>;
    /**
     * Destroy the validator
     */
    destroy(): Promise<void>;
    /**
     * Abstract method to be implemented by subclasses
     */
    protected abstract onDestroy(): Promise<void>;
    /**
     * Check if validator supports the input
     */
    protected isSupported(input: ValidationInput): boolean;
    /**
     * Pre-process input before validation
     */
    protected preProcess(input: ValidationInput): Promise<ValidationInput>;
    /**
     * Post-process issues after validation
     */
    protected postProcess(issues: ValidationIssue[], input: ValidationInput): Promise<ValidationIssue[]>;
    /**
     * Filter issues based on options
     */
    protected filterIssues(issues: ValidationIssue[], options: ValidationOptions): ValidationIssue[];
    /**
     * Create validation result
     */
    protected createResult(issues: ValidationIssue[], metrics?: ValidationMetrics): ValidationResult;
    /**
     * Create error result
     */
    protected createErrorResult(error: Error): ValidationResult;
    /**
     * Count lines in content
     */
    protected countLines(content: string): number;
    /**
     * Get plugin information
     */
    getPluginInfo(): ValidatorPlugin;
    /**
     * Get capabilities
     */
    getCapabilities(): ValidatorCapabilities;
    /**
     * Check if validator is initialized
     */
    isInitialized(): boolean;
    /**
     * Update configuration
     */
    updateConfig(config: Record<string, any>): void;
    /**
     * Get current configuration
     */
    getConfig(): Record<string, any>;
}
/**
 * Static Validator Base Class
 */
export declare abstract class StaticValidator extends BaseValidator {
    protected rules: Map<string, any>;
    protected onInitialize(): Promise<void>;
    protected abstract loadRules(): Promise<void>;
    protected onDestroy(): Promise<void>;
}
/**
 * AI Validator Base Class
 */
export declare abstract class AIValidator extends BaseValidator {
    protected model: string;
    protected endpoint: string;
    constructor(plugin: ValidatorPlugin, config?: Record<string, any>);
    protected onInitialize(): Promise<void>;
    protected abstract connectToModel(): Promise<void>;
    protected onDestroy(): Promise<void>;
    protected abstract disconnectFromModel(): Promise<void>;
}
/**
 * Hybrid Validator Base Class
 */
export declare abstract class HybridValidator extends BaseValidator {
    protected staticValidator?: StaticValidator;
    protected aiValidator?: AIValidator;
    protected onInitialize(): Promise<void>;
    protected abstract initializeStaticValidator(): Promise<void>;
    protected abstract initializeAIValidator(): Promise<void>;
    protected performValidation(input: ValidationInput): Promise<ValidationIssue[]>;
    protected abstract runStaticValidation(input: ValidationInput): Promise<ValidationIssue[]>;
    protected abstract runAIValidation(input: ValidationInput): Promise<ValidationIssue[]>;
    protected abstract mergeResults(staticIssues: ValidationIssue[], aiIssues: ValidationIssue[]): ValidationIssue[];
    protected onDestroy(): Promise<void>;
}
//# sourceMappingURL=baseValidator.d.ts.map