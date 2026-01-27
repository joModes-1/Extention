import { EventEmitter } from 'events';
import { ValidatorPlugin, ValidationInput, ValidationResult } from './types';
import { BaseValidator } from './baseValidator';
export interface PluginManagerOptions {
    pluginDirectory?: string;
    autoLoad?: boolean;
    maxConcurrent?: number;
    enableHotReload?: boolean;
    sandboxed?: boolean;
}
/**
 * Plugin Manager for dynamic validator loading and orchestration
 */
export declare class PluginManager extends EventEmitter {
    private registry;
    private loader;
    private validators;
    private options;
    private loadQueue;
    constructor(options?: PluginManagerOptions);
    /**
     * Install a plugin from a path or npm package
     */
    installPlugin(source: string): Promise<ValidatorPlugin>;
    /**
     * Uninstall a plugin
     */
    uninstallPlugin(pluginId: string): Promise<void>;
    /**
     * Update a plugin
     */
    updatePlugin(pluginId: string, source?: string): Promise<ValidatorPlugin>;
    /**
     * Enable/disable a plugin
     */
    togglePlugin(pluginId: string, enabled: boolean): Promise<void>;
    /**
     * Run validation using specific plugins
     */
    validate(input: ValidationInput, pluginIds?: string[]): Promise<ValidationResult[]>;
    /**
     * Run validation with a specific validator
     */
    private runValidation;
    /**
     * Check if validator is applicable to input
     */
    private isApplicable;
    /**
     * Create validator instance from plugin
     */
    private createValidator;
    /**
     * Auto-load plugins from directory
     */
    private autoLoadPlugins;
    /**
     * Enable hot reload for plugins
     */
    private enableHotReload;
    /**
     * Get all loaded plugins
     */
    getPlugins(): ValidatorPlugin[];
    /**
     * Get plugins by type
     */
    getPluginsByType(type: string): ValidatorPlugin[];
    /**
     * Get plugins by language
     */
    getPluginsByLanguage(language: string): ValidatorPlugin[];
    /**
     * Get plugin by ID
     */
    getPlugin(pluginId: string): ValidatorPlugin | undefined;
    /**
     * Get validator instance
     */
    getValidator(pluginId: string): BaseValidator | undefined;
    /**
     * Configure a plugin
     */
    configurePlugin(pluginId: string, config: Record<string, any>): void;
    /**
     * Get plugin statistics
     */
    getStatistics(): {
        total: number;
        active: number;
        byType: Record<string, number>;
        byLanguage: Record<string, number>;
    };
    /**
     * Chunk array for parallel processing
     */
    private chunkArray;
    /**
     * Cleanup and destroy all validators
     */
    destroy(): Promise<void>;
}
//# sourceMappingURL=pluginManager.d.ts.map