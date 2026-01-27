"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PluginRegistry = void 0;
/**
 * Plugin Registry for managing validator plugins
 */
class PluginRegistry {
    plugins = new Map();
    typeIndex = new Map();
    languageIndex = new Map();
    /**
     * Register a plugin
     */
    async register(plugin) {
        if (this.plugins.has(plugin.id)) {
            throw new Error(`Plugin ${plugin.id} is already registered`);
        }
        // Add to main registry
        this.plugins.set(plugin.id, plugin);
        // Update type index
        if (!this.typeIndex.has(plugin.type)) {
            this.typeIndex.set(plugin.type, new Set());
        }
        this.typeIndex.get(plugin.type).add(plugin.id);
        // Update language index
        if (plugin.supportedLanguages) {
            for (const language of plugin.supportedLanguages) {
                if (!this.languageIndex.has(language)) {
                    this.languageIndex.set(language, new Set());
                }
                this.languageIndex.get(language).add(plugin.id);
            }
        }
    }
    /**
     * Unregister a plugin
     */
    async unregister(pluginId) {
        const plugin = this.plugins.get(pluginId);
        if (!plugin) {
            return;
        }
        // Remove from main registry
        this.plugins.delete(pluginId);
        // Remove from type index
        this.typeIndex.get(plugin.type)?.delete(pluginId);
        // Remove from language index
        if (plugin.supportedLanguages) {
            for (const language of plugin.supportedLanguages) {
                this.languageIndex.get(language)?.delete(pluginId);
            }
        }
    }
    /**
     * Get a plugin by ID
     */
    get(pluginId) {
        return this.plugins.get(pluginId);
    }
    /**
     * Get all plugins
     */
    getAll() {
        return Array.from(this.plugins.values());
    }
    /**
     * Find plugins by type
     */
    findByType(type) {
        const ids = this.typeIndex.get(type);
        if (!ids)
            return [];
        return Array.from(ids)
            .map(id => this.plugins.get(id))
            .filter(p => p !== undefined);
    }
    /**
     * Find plugins by language
     */
    findByLanguage(language) {
        const ids = this.languageIndex.get(language);
        if (!ids)
            return [];
        return Array.from(ids)
            .map(id => this.plugins.get(id))
            .filter(p => p !== undefined);
    }
    /**
     * Check if a plugin is registered
     */
    has(pluginId) {
        return this.plugins.has(pluginId);
    }
    /**
     * Clear all plugins
     */
    clear() {
        this.plugins.clear();
        this.typeIndex.clear();
        this.languageIndex.clear();
    }
    /**
     * Get registry statistics
     */
    getStats() {
        const byType = {};
        const byLanguage = {};
        for (const [type, ids] of this.typeIndex) {
            byType[type] = ids.size;
        }
        for (const [language, ids] of this.languageIndex) {
            byLanguage[language] = ids.size;
        }
        return {
            total: this.plugins.size,
            byType,
            byLanguage
        };
    }
}
exports.PluginRegistry = PluginRegistry;
//# sourceMappingURL=registry.js.map