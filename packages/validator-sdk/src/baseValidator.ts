import {
  ValidatorPlugin,
  ValidationInput,
  ValidationResult,
  ValidationOptions,
  ValidationContext,
  ValidatorLifecycle,
  ValidatorCapabilities,
  ValidationIssue,
  ValidationMetrics
} from './types';

/**
 * Base class for all validator plugins
 */
export abstract class BaseValidator implements ValidatorLifecycle {
  protected plugin: ValidatorPlugin;
  protected initialized: boolean = false;
  protected config: Record<string, any> = {};

  constructor(plugin: ValidatorPlugin, config?: Record<string, any>) {
    this.plugin = plugin;
    this.config = config || {};
  }

  /**
   * Initialize the validator
   */
  public async initialize(): Promise<void> {
    if (this.initialized) {
      return;
    }

    await this.onInitialize();
    this.initialized = true;
  }

  /**
   * Abstract method to be implemented by subclasses
   */
  protected abstract onInitialize(): Promise<void>;

  /**
   * Validate content
   */
  public async validate(input: ValidationInput): Promise<ValidationResult> {
    if (!this.initialized) {
      await this.initialize();
    }

    const startTime = Date.now();

    try {
      // Check if validator supports the file type/language
      if (!this.isSupported(input)) {
        return this.createResult([], { executionTime: 0, issuesFound: 0 });
      }

      // Apply pre-processing hooks
      const processedInput = await this.preProcess(input);

      // Perform validation
      const issues = await this.performValidation(processedInput);

      // Apply post-processing hooks
      const finalIssues = await this.postProcess(issues, input);

      // Calculate metrics
      const metrics: ValidationMetrics = {
        executionTime: Date.now() - startTime,
        issuesFound: finalIssues.length,
        linesAnalyzed: this.countLines(input.content),
        cached: false
      };

      return this.createResult(finalIssues, metrics);
    } catch (error: any) {
      return this.createErrorResult(error);
    }
  }

  /**
   * Abstract method for actual validation logic
   */
  protected abstract performValidation(input: ValidationInput): Promise<ValidationIssue[]>;

  /**
   * Destroy the validator
   */
  public async destroy(): Promise<void> {
    if (!this.initialized) {
      return;
    }

    await this.onDestroy();
    this.initialized = false;
  }

  /**
   * Abstract method to be implemented by subclasses
   */
  protected abstract onDestroy(): Promise<void>;

  /**
   * Check if validator supports the input
   */
  protected isSupported(input: ValidationInput): boolean {
    // Check language support
    if (this.plugin.supportedLanguages && input.language) {
      if (!this.plugin.supportedLanguages.includes(input.language)) {
        return false;
      }
    }

    // Check file type support
    if (this.plugin.supportedFileTypes && input.fileType) {
      if (!this.plugin.supportedFileTypes.includes(input.fileType)) {
        return false;
      }
    }

    return true;
  }

  /**
   * Pre-process input before validation
   */
  protected async preProcess(input: ValidationInput): Promise<ValidationInput> {
    // Default implementation - no processing
    return input;
  }

  /**
   * Post-process issues after validation
   */
  protected async postProcess(
    issues: ValidationIssue[],
    input: ValidationInput
  ): Promise<ValidationIssue[]> {
    // Default implementation - filter by options
    if (input.options) {
      return this.filterIssues(issues, input.options);
    }
    return issues;
  }

  /**
   * Filter issues based on options
   */
  protected filterIssues(
    issues: ValidationIssue[],
    options: ValidationOptions
  ): ValidationIssue[] {
    let filtered = [...issues];

    // Filter by severity
    if (options.severity && options.severity !== 'all') {
      filtered = filtered.filter(issue => issue.severity === options.severity);
    }

    // Filter by rules
    if (options.rules && options.rules.length > 0) {
      filtered = filtered.filter(issue => 
        issue.rule && options.rules!.includes(issue.rule)
      );
    }

    // Exclude rules
    if (options.excludeRules && options.excludeRules.length > 0) {
      filtered = filtered.filter(issue => 
        !issue.rule || !options.excludeRules!.includes(issue.rule)
      );
    }

    // Limit number of issues
    if (options.maxIssues && filtered.length > options.maxIssues) {
      filtered = filtered.slice(0, options.maxIssues);
    }

    return filtered;
  }

  /**
   * Create validation result
   */
  protected createResult(
    issues: ValidationIssue[],
    metrics?: ValidationMetrics
  ): ValidationResult {
    return {
      pluginId: this.plugin.id,
      pluginVersion: this.plugin.version,
      success: true,
      issues,
      metrics
    };
  }

  /**
   * Create error result
   */
  protected createErrorResult(error: Error): ValidationResult {
    return {
      pluginId: this.plugin.id,
      pluginVersion: this.plugin.version,
      success: false,
      issues: [],
      error: error.message
    };
  }

  /**
   * Count lines in content
   */
  protected countLines(content: string): number {
    return content.split('\n').length;
  }

  /**
   * Get plugin information
   */
  public getPluginInfo(): ValidatorPlugin {
    return { ...this.plugin };
  }

  /**
   * Get capabilities
   */
  public getCapabilities(): ValidatorCapabilities {
    return { ...this.plugin.capabilities };
  }

  /**
   * Check if validator is initialized
   */
  public isInitialized(): boolean {
    return this.initialized;
  }

  /**
   * Update configuration
   */
  public updateConfig(config: Record<string, any>): void {
    this.config = { ...this.config, ...config };
  }

  /**
   * Get current configuration
   */
  public getConfig(): Record<string, any> {
    return { ...this.config };
  }
}

/**
 * Static Validator Base Class
 */
export abstract class StaticValidator extends BaseValidator {
  protected rules: Map<string, any> = new Map();

  protected async onInitialize(): Promise<void> {
    await this.loadRules();
  }

  protected abstract loadRules(): Promise<void>;

  protected async onDestroy(): Promise<void> {
    this.rules.clear();
  }
}

/**
 * AI Validator Base Class
 */
export abstract class AIValidator extends BaseValidator {
  protected model: string;
  protected endpoint: string;

  constructor(plugin: ValidatorPlugin, config?: Record<string, any>) {
    super(plugin, config);
    this.model = config?.model || '';
    this.endpoint = config?.endpoint || '';
  }

  protected async onInitialize(): Promise<void> {
    await this.connectToModel();
  }

  protected abstract connectToModel(): Promise<void>;

  protected async onDestroy(): Promise<void> {
    await this.disconnectFromModel();
  }

  protected abstract disconnectFromModel(): Promise<void>;
}

/**
 * Hybrid Validator Base Class
 */
export abstract class HybridValidator extends BaseValidator {
  protected staticValidator?: StaticValidator;
  protected aiValidator?: AIValidator;

  protected async onInitialize(): Promise<void> {
    await Promise.all([
      this.initializeStaticValidator(),
      this.initializeAIValidator()
    ]);
  }

  protected abstract initializeStaticValidator(): Promise<void>;
  protected abstract initializeAIValidator(): Promise<void>;

  protected async performValidation(input: ValidationInput): Promise<ValidationIssue[]> {
    const results = await Promise.all([
      this.staticValidator ? this.runStaticValidation(input) : Promise.resolve([]),
      this.aiValidator ? this.runAIValidation(input) : Promise.resolve([])
    ]);

    return this.mergeResults(results[0], results[1]);
  }

  protected abstract runStaticValidation(input: ValidationInput): Promise<ValidationIssue[]>;
  protected abstract runAIValidation(input: ValidationInput): Promise<ValidationIssue[]>;
  protected abstract mergeResults(
    staticIssues: ValidationIssue[],
    aiIssues: ValidationIssue[]
  ): ValidationIssue[];

  protected async onDestroy(): Promise<void> {
    await Promise.all([
      this.staticValidator?.destroy(),
      this.aiValidator?.destroy()
    ]);
  }
}
