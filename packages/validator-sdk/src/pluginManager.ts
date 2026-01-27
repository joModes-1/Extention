import { EventEmitter } from 'events';
import { ValidatorPlugin, ValidationInput, ValidationResult, PluginManifest } from './types';
import { BaseValidator } from './baseValidator';
import { PluginRegistry } from './registry';
import { PluginLoader } from './loader';
import { logger } from './logger';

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
export class PluginManager extends EventEmitter {
  private registry: PluginRegistry;
  private loader: PluginLoader;
  private validators: Map<string, BaseValidator> = new Map();
  private options: PluginManagerOptions;
  private loadQueue: Set<string> = new Set();

  constructor(options?: PluginManagerOptions) {
    super();
    
    this.options = {
      pluginDirectory: './plugins',
      autoLoad: true,
      maxConcurrent: 10,
      enableHotReload: false,
      sandboxed: false,
      ...options
    };

    this.registry = new PluginRegistry();
    this.loader = new PluginLoader({
      pluginDirectory: this.options.pluginDirectory!,
      sandboxed: this.options.sandboxed!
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
  public async installPlugin(source: string): Promise<ValidatorPlugin> {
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
      logger.info(`Plugin ${plugin.name} v${plugin.version} installed successfully`);

      return plugin;
    } catch (error) {
      this.emit('plugin:install-error', { source, error });
      logger.error(`Failed to install plugin from ${source}:`, error);
      throw error;
    }
  }

  /**
   * Uninstall a plugin
   */
  public async uninstallPlugin(pluginId: string): Promise<void> {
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
      logger.info(`Plugin ${pluginId} uninstalled successfully`);
    } catch (error) {
      this.emit('plugin:uninstall-error', { pluginId, error });
      logger.error(`Failed to uninstall plugin ${pluginId}:`, error);
      throw error;
    }
  }

  /**
   * Update a plugin
   */
  public async updatePlugin(pluginId: string, source?: string): Promise<ValidatorPlugin> {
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
      logger.info(`Plugin ${pluginId} updated to v${updatedPlugin.version}`);

      return updatedPlugin;
    } catch (error) {
      this.emit('plugin:update-error', { pluginId, error });
      logger.error(`Failed to update plugin ${pluginId}:`, error);
      throw error;
    }
  }

  /**
   * Enable/disable a plugin
   */
  public async togglePlugin(pluginId: string, enabled: boolean): Promise<void> {
    const validator = this.validators.get(pluginId);
    if (!validator) {
      throw new Error(`Plugin ${pluginId} not found`);
    }

    if (enabled && !validator.isInitialized()) {
      await validator.initialize();
      this.emit('plugin:enabled', { pluginId });
    } else if (!enabled && validator.isInitialized()) {
      await validator.destroy();
      this.emit('plugin:disabled', { pluginId });
    }
  }

  /**
   * Run validation using specific plugins
   */
  public async validate(
    input: ValidationInput,
    pluginIds?: string[]
  ): Promise<ValidationResult[]> {
    const plugins = pluginIds || Array.from(this.validators.keys());
    const results: ValidationResult[] = [];

    // Filter validators based on input
    const applicableValidators = plugins
      .map(id => this.validators.get(id))
      .filter(v => v && this.isApplicable(v, input));

    // Run validations in parallel with concurrency limit
    const chunks = this.chunkArray(applicableValidators, this.options.maxConcurrent || 10);

    for (const chunk of chunks) {
      const chunkResults = await Promise.all(
        chunk.map(validator => this.runValidation(validator!, input))
      );
      results.push(...chunkResults);
    }

    return results;
  }

  /**
   * Run validation with a specific validator
   */
  private async runValidation(
    validator: BaseValidator,
    input: ValidationInput
  ): Promise<ValidationResult> {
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
    } catch (error) {
      const errorResult: ValidationResult = {
        pluginId: validator.getPluginInfo().id,
        pluginVersion: validator.getPluginInfo().version,
        success: false,
        issues: [],
        error: (error as Error).message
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
  private isApplicable(validator: BaseValidator, input: ValidationInput): boolean {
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
  private async createValidator(plugin: ValidatorPlugin): Promise<BaseValidator> {
    try {
      // Get the validator class from the loader
      const ValidatorClass = await this.loader.getValidatorClass(plugin.id);
      
      // Ensure it's a constructor function, not abstract
      if (typeof ValidatorClass !== 'function') {
        throw new Error(`Invalid validator class for plugin ${plugin.id}`);
      }
      
      // Create instance with plugin configuration
      // Cast to any to bypass abstract class restriction
      return new (ValidatorClass as any)(plugin, this.options);
    } catch (error: any) {
      throw new Error(`Failed to create validator for plugin ${plugin.id}: ${error?.message || error}`);
    }
  }

  /**
   * Auto-load plugins from directory
   */
  private async autoLoadPlugins(): Promise<void> {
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
    } catch (error) {
      logger.error('Failed to auto-load plugins:', error);
    }
  }

  /**
   * Enable hot reload for plugins
   */
  private enableHotReload(): void {
    // Watch plugin directory for changes
    // This would use fs.watch or chokidar in production
    logger.info('Hot reload enabled for plugins');
  }

  /**
   * Get all loaded plugins
   */
  public getPlugins(): ValidatorPlugin[] {
    return this.registry.getAll();
  }

  /**
   * Get plugins by type
   */
  public getPluginsByType(type: string): ValidatorPlugin[] {
    return this.registry.findByType(type);
  }

  /**
   * Get plugins by language
   */
  public getPluginsByLanguage(language: string): ValidatorPlugin[] {
    return this.registry.findByLanguage(language);
  }

  /**
   * Get plugin by ID
   */
  public getPlugin(pluginId: string): ValidatorPlugin | undefined {
    return this.registry.get(pluginId);
  }

  /**
   * Get validator instance
   */
  public getValidator(pluginId: string): BaseValidator | undefined {
    return this.validators.get(pluginId);
  }

  /**
   * Configure a plugin
   */
  public configurePlugin(pluginId: string, config: Record<string, any>): void {
    const validator = this.validators.get(pluginId);
    if (validator) {
      validator.updateConfig(config);
      this.emit('plugin:configured', { pluginId, config });
    }
  }

  /**
   * Get plugin statistics
   */
  public getStatistics(): {
    total: number;
    active: number;
    byType: Record<string, number>;
    byLanguage: Record<string, number>;
  } {
    const plugins = this.getPlugins();
    const active = Array.from(this.validators.values())
      .filter(v => v.isInitialized()).length;

    const byType: Record<string, number> = {};
    const byLanguage: Record<string, number> = {};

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
  private chunkArray<T>(array: T[], size: number): T[][] {
    const chunks: T[][] = [];
    for (let i = 0; i < array.length; i += size) {
      chunks.push(array.slice(i, i + size));
    }
    return chunks;
  }

  /**
   * Cleanup and destroy all validators
   */
  public async destroy(): Promise<void> {
    // Destroy all validators
    const destroyPromises = Array.from(this.validators.values())
      .map(validator => validator.destroy());

    await Promise.all(destroyPromises);

    this.validators.clear();
    this.removeAllListeners();

    logger.info('Plugin manager destroyed');
  }
}
