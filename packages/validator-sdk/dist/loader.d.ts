import { ValidatorPlugin } from './types';
import { BaseValidator } from './baseValidator';
export interface LoaderOptions {
    pluginDirectory?: string;
    sandboxed?: boolean;
    allowedTypes?: string[];
    autoRegister?: boolean;
    requireManifest?: boolean;
    cacheEnabled?: boolean;
    maxPlugins?: number;
    timeout?: number;
    installDeps?: boolean;
}
export interface PluginCache {
    [pluginId: string]: {
        plugin: ValidatorPlugin;
        validatorClass?: any;
        lastLoaded: number;
        loadCount: number;
        averageLoadTime: number;
    };
}
export interface PluginDependency {
    name: string;
    version: string;
    optional?: boolean;
}
export interface PluginHealth {
    status: 'healthy' | 'degraded' | 'unhealthy';
    lastCheck: number;
    issues: string[];
    metrics: {
        loadTime: number;
        memoryUsage: number;
        errorRate: number;
    };
}
export declare class PluginLoader {
    private plugins;
    private validators;
    private cache;
    private health;
    private dependencies;
    private options;
    private loadPromises;
    constructor(options?: LoaderOptions);
    /**
     * Load a plugin from source path or npm package
     */
    load(source: string): Promise<ValidatorPlugin>;
    /**
     * Perform the actual loading logic
     */
    private performLoad;
    /**
     * Load all plugins from the plugin directory
     */
    loadAll(): Promise<ValidatorPlugin[]>;
    /**
     * Load plugin from file system path
     */
    private loadFromPath;
    /**
     * Load plugin from npm package
     */
    private loadFromPackage;
    /**
     * Install npm package
     */
    private installPackage;
    /**
     * Load dependencies for a plugin
     */
    private loadDependencies;
    /**
     * Load validator class from plugin path
     */
    private loadValidatorClass;
    /**
     * Build a fallback manifest when none is present and requireManifest=false
     */
    private buildFallbackManifest;
    /**
     * Dynamic import with sandboxing
     */
    private dynamicImport;
    /**
     * Create sandboxed require function
     */
    private createSandboxRequire;
    /**
     * Validate plugin manifest
     */
    private validateManifest;
    /**
     * Check if path exists
     */
    private fileExists;
    /**
     * Check if path is valid
     */
    private isValidPath;
    /**
     * Unload a plugin
     */
    unload(pluginId: string): Promise<void>;
    /**
     * Check if plugin is loaded
     */
    isLoaded(pluginId: string): boolean;
    /**
     * Reload a plugin
     */
    reload(pluginId: string): Promise<void>;
    /**
     * Get validator class for a plugin
     */
    getValidatorClass(pluginId: string): Promise<typeof BaseValidator>;
    /**
     * Discover available plugins
     */
    discoverPlugins(): Promise<string[]>;
    /**
     * Get all loaded plugins
     */
    getPlugins(): ValidatorPlugin[];
    /**
     * Get plugin by ID
     */
    getPlugin(pluginId: string): ValidatorPlugin | undefined;
    /**
     * Get plugin statistics
     */
    getStats(): {
        total: number;
        byType: Record<string, number>;
        cache: PluginCache;
    };
    /**
     * Check plugin health
     */
    checkHealth(pluginId: string): Promise<PluginHealth>;
    /**
     * Get all plugin health
     */
    getAllHealth(): Promise<Map<string, PluginHealth>>;
    /**
     * Clear cache
     */
    clearCache(): void;
    /**
     * Get cache statistics
     */
    getCacheStats(): {
        size: number;
        hitRate: number;
        totalLoads: number;
    };
}
//# sourceMappingURL=loader.d.ts.map