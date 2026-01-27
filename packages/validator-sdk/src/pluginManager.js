"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PluginManager = void 0;
const events_1 = require("events");
const registry_1 = require("./registry");
const loader_1 = require("./loader");
const logger_1 = require("./logger");
/**
 * Plugin Manager for dynamic validator loading and orchestration
 */
class PluginManager extends events_1.EventEmitter {
    registry;
    loader;
    validators = new Map();
    options;
    loadQueue = new Set();
    constructor(options) {
        super();
        this.options = {
            pluginDirectory: './plugins',
            autoLoad: true,
            maxConcurrent: 10,
            enableHotReload: false,
            sandboxed: false,
            ...options
        };
        this.registry = new registry_1.PluginRegistry();
        this.loader = new loader_1.PluginLoader({
            pluginDirectory: this.options.pluginDirectory,
            sandboxed: this.options.sandboxed
        });
        if (this.options.autoLoad) {
            this.autoLoadPlugins();
        }
        if (this.options.enableHotReload) {
            this.enableHotReload();
        }
    }
    /**
     * Install a plugin from a path or npm package
     */
    async installPlugin(source) {
        try {
            this.emit('plugin:installing', { source });
            // Load the plugin
            const plugin = await this.loader.load(source);
            // Register the plugin
            await this.registry.register(plugin);
            // Create validator instance
            const validator = await this.createValidator(plugin);
            this.validators.set(plugin.id, validator);
            // Initialize the validator
            await validator.initialize();
            this.emit('plugin:installed', { plugin });
            logger_1.logger.info(`Plugin ${plugin.name} v${plugin.version} installed successfully`);
            return plugin;
        }
        catch (error) {
            this.emit('plugin:install-error', { source, error });
            logger_1.logger.error(`Failed to install plugin from ${source}:`, error);
            throw error;
        }
    }
    /**
     * Uninstall a plugin
     */
    async uninstallPlugin(pluginId) {
        try {
            this.emit('plugin:uninstalling', { pluginId });
            // Get validator instance
            const validator = this.validators.get(pluginId);
            if (validator) {
                await validator.destroy();
                this.validators.delete(pluginId);
            }
            // Unregister from registry
            await this.registry.unregister(pluginId);
            // Unload the plugin
            await this.loader.unload(pluginId);
            this.emit('plugin:uninstalled', { pluginId });
            logger_1.logger.info(`Plugin ${pluginId} uninstalled successfully`);
        }
        catch (error) {
            this.emit('plugin:uninstall-error', { pluginId, error });
            logger_1.logger.error(`Failed to uninstall plugin ${pluginId}:`, error);
            throw error;
        }
    }
    /**
     * Update a plugin
     */
    async updatePlugin(pluginId, source) {
        try {
            this.emit('plugin:updating', { pluginId });
            // Get current plugin
            const currentPlugin = this.registry.get(pluginId);
            if (!currentPlugin) {
                throw new Error(`Plugin ${pluginId} not found`);
            }
            // Uninstall current version
            await this.uninstallPlugin(pluginId);
            // Install new version
            const updatedPlugin = await this.installPlugin(source || currentPlugin.metadata?.repository || pluginId);
            this.emit('plugin:updated', { plugin: updatedPlugin });
            logger_1.logger.info(`Plugin ${pluginId} updated to v${updatedPlugin.version}`);
            return updatedPlugin;
        }
        catch (error) {
            this.emit('plugin:update-error', { pluginId, error });
            logger_1.logger.error(`Failed to update plugin ${pluginId}:`, error);
            throw error;
        }
    }
    /**
     * Enable/disable a plugin
     */
    async togglePlugin(pluginId, enabled) {
        const validator = this.validators.get(pluginId);
        if (!validator) {
            throw new Error(`Plugin ${pluginId} not found`);
        }
        if (enabled && !validator.isInitialized()) {
            await validator.initialize();
            this.emit('plugin:enabled', { pluginId });
        }
        else if (!enabled && validator.isInitialized()) {
            await validator.destroy();
            this.emit('plugin:disabled', { pluginId });
        }
    }
    /**
     * Run validation using specific plugins
     */
    async validate(input, pluginIds) {
        const plugins = pluginIds || Array.from(this.validators.keys());
        const results = [];
        // Filter validators based on input
        const applicableValidators = plugins
            .map(id => this.validators.get(id))
            .filter(v => v && this.isApplicable(v, input));
        // Run validations in parallel with concurrency limit
        const chunks = this.chunkArray(applicableValidators, this.options.maxConcurrent || 10);
        for (const chunk of chunks) {
            const chunkResults = await Promise.all(chunk.map(validator => this.runValidation(validator, input)));
            results.push(...chunkResults);
        }
        return results;
    }
    /**
     * Run validation with a specific validator
     */
    async runValidation(validator, input) {
        try {
            this.emit('validation:start', {
                pluginId: validator.getPluginInfo().id,
                input
            });
            const result = await validator.validate(input);
            this.emit('validation:complete', {
                pluginId: validator.getPluginInfo().id,
                result
            });
            return result;
        }
        catch (error) {
            const errorResult = {
                pluginId: validator.getPluginInfo().id,
                pluginVersion: validator.getPluginInfo().version,
                success: false,
                issues: [],
                error: error.message
            };
            this.emit('validation:error', {
                pluginId: validator.getPluginInfo().id,
                error
            });
            return errorResult;
        }
    }
    /**
     * Check if validator is applicable to input
     */
    isApplicable(validator, input) {
        const plugin = validator.getPluginInfo();
        // Check language support
        if (plugin.supportedLanguages && input.language) {
            if (!plugin.supportedLanguages.includes(input.language)) {
                return false;
            }
        }
        // Check file type support
        if (plugin.supportedFileTypes && input.fileType) {
            if (!plugin.supportedFileTypes.includes(input.fileType)) {
                return false;
            }
        }
        return true;
    }
    /**
     * Create validator instance from plugin
     */
    async createValidator(plugin) {
        try {
            // Get the validator class from the loader
            const ValidatorClass = await this.loader.getValidatorClass(plugin.id);
            // Ensure it's a constructor function, not abstract
            if (typeof ValidatorClass !== 'function') {
                throw new Error(`Invalid validator class for plugin ${plugin.id}`);
            }
            // Create instance with plugin configuration
            // Cast to any to bypass abstract class restriction
            return new ValidatorClass(plugin, this.options);
        }
        catch (error) {
            throw new Error(`Failed to create validator for plugin ${plugin.id}: ${error?.message || error}`);
        }
    }
    /**
     * Auto-load plugins from directory
     */
    async autoLoadPlugins() {
        try {
            const plugins = await this.loader.discoverPlugins();
            for (const pluginPath of plugins) {
                if (!this.loadQueue.has(pluginPath)) {
                    this.loadQueue.add(pluginPath);
                    this.installPlugin(pluginPath).finally(() => {
                        this.loadQueue.delete(pluginPath);
                    });
                }
            }
        }
        catch (error) {
            logger_1.logger.error('Failed to auto-load plugins:', error);
        }
    }
    /**
     * Enable hot reload for plugins
     */
    enableHotReload() {
        // Watch plugin directory for changes
        // This would use fs.watch or chokidar in production
        logger_1.logger.info('Hot reload enabled for plugins');
    }
    /**
     * Get all loaded plugins
     */
    getPlugins() {
        return this.registry.getAll();
    }
    /**
     * Get plugins by type
     */
    getPluginsByType(type) {
        return this.registry.findByType(type);
    }
    /**
     * Get plugins by language
     */
    getPluginsByLanguage(language) {
        return this.registry.findByLanguage(language);
    }
    /**
     * Get plugin by ID
     */
    getPlugin(pluginId) {
        return this.registry.get(pluginId);
    }
    /**
     * Get validator instance
     */
    getValidator(pluginId) {
        return this.validators.get(pluginId);
    }
    /**
     * Configure a plugin
     */
    configurePlugin(pluginId, config) {
        const validator = this.validators.get(pluginId);
        if (validator) {
            validator.updateConfig(config);
            this.emit('plugin:configured', { pluginId, config });
        }
    }
    /**
     * Get plugin statistics
     */
    getStatistics() {
        const plugins = this.getPlugins();
        const active = Array.from(this.validators.values())
            .filter(v => v.isInitialized()).length;
        const byType = {};
        const byLanguage = {};
        for (const plugin of plugins) {
            // Count by type
            byType[plugin.type] = (byType[plugin.type] || 0) + 1;
            // Count by language
            if (plugin.supportedLanguages) {
                for (const lang of plugin.supportedLanguages) {
                    byLanguage[lang] = (byLanguage[lang] || 0) + 1;
                }
            }
        }
        return {
            total: plugins.length,
            active,
            byType,
            byLanguage
        };
    }
    /**
     * Chunk array for parallel processing
     */
    chunkArray(array, size) {
        const chunks = [];
        for (let i = 0; i < array.length; i += size) {
            chunks.push(array.slice(i, i + size));
        }
        return chunks;
    }
    /**
     * Cleanup and destroy all validators
     */
    async destroy() {
        // Destroy all validators
        const destroyPromises = Array.from(this.validators.values())
            .map(validator => validator.destroy());
        await Promise.all(destroyPromises);
        this.validators.clear();
        this.removeAllListeners();
        logger_1.logger.info('Plugin manager destroyed');
    }
}
exports.PluginManager = PluginManager;
//# sourceMappingURL=pluginManager.js.map