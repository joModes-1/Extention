import { ValidatorPlugin } from './types';

/**
 * Plugin Registry for managing validator plugins
 */
export class PluginRegistry {
  private plugins: Map<string, ValidatorPlugin> = new Map();
  private typeIndex: Map<string, Set<string>> = new Map();
  private languageIndex: Map<string, Set<string>> = new Map();

  /**
   * Register a plugin
   */
  public async register(plugin: ValidatorPlugin): Promise<void> {
    if (this.plugins.has(plugin.id)) {
      throw new Error(`Plugin ${plugin.id} is already registered`);
    }

    // Add to main registry
    this.plugins.set(plugin.id, plugin);

    // Update type index
    if (!this.typeIndex.has(plugin.type)) {
      this.typeIndex.set(plugin.type, new Set());
    }
    this.typeIndex.get(plugin.type)!.add(plugin.id);

    // Update language index
    if (plugin.supportedLanguages) {
      for (const language of plugin.supportedLanguages) {
        if (!this.languageIndex.has(language)) {
          this.languageIndex.set(language, new Set());
        }
        this.languageIndex.get(language)!.add(plugin.id);
      }
    }
  }

  /**
   * Unregister a plugin
   */
  public async unregister(pluginId: string): Promise<void> {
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
  public get(pluginId: string): ValidatorPlugin | undefined {
    return this.plugins.get(pluginId);
  }

  /**
   * Get all plugins
   */
  public getAll(): ValidatorPlugin[] {
    return Array.from(this.plugins.values());
  }

  /**
   * Find plugins by type
   */
  public findByType(type: string): ValidatorPlugin[] {
    const ids = this.typeIndex.get(type);
    if (!ids) return [];
    
    return Array.from(ids)
      .map(id => this.plugins.get(id))
      .filter(p => p !== undefined) as ValidatorPlugin[];
  }

  /**
   * Find plugins by language
   */
  public findByLanguage(language: string): ValidatorPlugin[] {
    const ids = this.languageIndex.get(language);
    if (!ids) return [];
    
    return Array.from(ids)
      .map(id => this.plugins.get(id))
      .filter(p => p !== undefined) as ValidatorPlugin[];
  }

  /**
   * Check if a plugin is registered
   */
  public has(pluginId: string): boolean {
    return this.plugins.has(pluginId);
  }

  /**
   * Clear all plugins
   */
  public clear(): void {
    this.plugins.clear();
    this.typeIndex.clear();
    this.languageIndex.clear();
  }

  /**
   * Get registry statistics
   */
  public getStats(): {
    total: number;
    byType: Record<string, number>;
    byLanguage: Record<string, number>;
  } {
    const byType: Record<string, number> = {};
    const byLanguage: Record<string, number> = {};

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
