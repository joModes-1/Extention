"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.HybridValidator = exports.AIValidator = exports.StaticValidator = exports.BaseValidator = void 0;
/**
 * Base class for all validator plugins
 */
class BaseValidator {
    plugin;
    initialized = false;
    config = {};
    constructor(plugin, config) {
        this.plugin = plugin;
        this.config = config || {};
    }
    /**
     * Initialize the validator
     */
    async initialize() {
        if (this.initialized) {
            return;
        }
        await this.onInitialize();
        this.initialized = true;
    }
    /**
     * Validate content
     */
    async validate(input) {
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
            const metrics = {
                executionTime: Date.now() - startTime,
                issuesFound: finalIssues.length,
                linesAnalyzed: this.countLines(input.content),
                cached: false
            };
            return this.createResult(finalIssues, metrics);
        }
        catch (error) {
            return this.createErrorResult(error);
        }
    }
    /**
     * Destroy the validator
     */
    async destroy() {
        if (!this.initialized) {
            return;
        }
        await this.onDestroy();
        this.initialized = false;
    }
    /**
     * Check if validator supports the input
     */
    isSupported(input) {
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
    async preProcess(input) {
        // Default implementation - no processing
        return input;
    }
    /**
     * Post-process issues after validation
     */
    async postProcess(issues, input) {
        // Default implementation - filter by options
        if (input.options) {
            return this.filterIssues(issues, input.options);
        }
        return issues;
    }
    /**
     * Filter issues based on options
     */
    filterIssues(issues, options) {
        let filtered = [...issues];
        // Filter by severity
        if (options.severity && options.severity !== 'all') {
            filtered = filtered.filter(issue => issue.severity === options.severity);
        }
        // Filter by rules
        if (options.rules && options.rules.length > 0) {
            filtered = filtered.filter(issue => issue.rule && options.rules.includes(issue.rule));
        }
        // Exclude rules
        if (options.excludeRules && options.excludeRules.length > 0) {
            filtered = filtered.filter(issue => !issue.rule || !options.excludeRules.includes(issue.rule));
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
    createResult(issues, metrics) {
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
    createErrorResult(error) {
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
    countLines(content) {
        return content.split('\n').length;
    }
    /**
     * Get plugin information
     */
    getPluginInfo() {
        return { ...this.plugin };
    }
    /**
     * Get capabilities
     */
    getCapabilities() {
        return { ...this.plugin.capabilities };
    }
    /**
     * Check if validator is initialized
     */
    isInitialized() {
        return this.initialized;
    }
    /**
     * Update configuration
     */
    updateConfig(config) {
        this.config = { ...this.config, ...config };
    }
    /**
     * Get current configuration
     */
    getConfig() {
        return { ...this.config };
    }
}
exports.BaseValidator = BaseValidator;
/**
 * Static Validator Base Class
 */
class StaticValidator extends BaseValidator {
    rules = new Map();
    async onInitialize() {
        await this.loadRules();
    }
    async onDestroy() {
        this.rules.clear();
    }
}
exports.StaticValidator = StaticValidator;
/**
 * AI Validator Base Class
 */
class AIValidator extends BaseValidator {
    model;
    endpoint;
    constructor(plugin, config) {
        super(plugin, config);
        this.model = config?.model || '';
        this.endpoint = config?.endpoint || '';
    }
    async onInitialize() {
        await this.connectToModel();
    }
    async onDestroy() {
        await this.disconnectFromModel();
    }
}
exports.AIValidator = AIValidator;
/**
 * Hybrid Validator Base Class
 */
class HybridValidator extends BaseValidator {
    staticValidator;
    aiValidator;
    async onInitialize() {
        await Promise.all([
            this.initializeStaticValidator(),
            this.initializeAIValidator()
        ]);
    }
    async performValidation(input) {
        const results = await Promise.all([
            this.staticValidator ? this.runStaticValidation(input) : Promise.resolve([]),
            this.aiValidator ? this.runAIValidation(input) : Promise.resolve([])
        ]);
        return this.mergeResults(results[0], results[1]);
    }
    async onDestroy() {
        await Promise.all([
            this.staticValidator?.destroy(),
            this.aiValidator?.destroy()
        ]);
    }
}
exports.HybridValidator = HybridValidator;
//# sourceMappingURL=baseValidator.js.map