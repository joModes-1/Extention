import { ValidatorPlugin } from './types';
/**
 * Plugin Registry for managing validator plugins
 */
export declare class PluginRegistry {
    private plugins;
    private typeIndex;
    private languageIndex;
    /**
     * Register a plugin
     */
    register(plugin: ValidatorPlugin): Promise<void>;
    /**
     * Unregister a plugin
     */
    unregister(pluginId: string): Promise<void>;
    /**
     * Get a plugin by ID
     */
    get(pluginId: string): ValidatorPlugin | undefined;
    /**
     * Get all plugins
     */
    getAll(): ValidatorPlugin[];
    /**
     * Find plugins by type
     */
    findByType(type: string): ValidatorPlugin[];
    /**
     * Find plugins by language
     */
    findByLanguage(language: string): ValidatorPlugin[];
    /**
     * Check if a plugin is registered
     */
    has(pluginId: string): boolean;
    /**
     * Clear all plugins
     */
    clear(): void;
    /**
     * Get registry statistics
     */
    getStats(): {
        total: number;
        byType: Record<string, number>;
        byLanguage: Record<string, number>;
    };
}
//# sourceMappingURL=registry.d.ts.map