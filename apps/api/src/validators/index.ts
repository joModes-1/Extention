import { PluginLoader, PluginRegistry, Validator } from '@ai-validator/validator-sdk';
import { logger } from '../config/logger';
import path from 'path';

const registry = new PluginRegistry();
let loaderRef: PluginLoader | null = null;

export async function loadValidators(): Promise<void> {
  try {
    const codeDir = path.join(__dirname, '../../../../packages/validators/code');
    const readyDir = path.join(__dirname, '../../../../packages/validators/ready');

    const loader = new PluginLoader({
      // Point to code validators folder (contains sub-plugins like eslint, openai)
      pluginDirectory: codeDir,
      allowedTypes: ['static', 'ai', 'hybrid', 'custom'],
      autoRegister: true,
      requireManifest: true
    });

    loaderRef = loader;

    let validators: any[] = [];

    // Load from code directory
    try {
      const codeValidators = await loader.loadAll();
      validators.push(...codeValidators);
      logger.info(`Loaded ${codeValidators.length} validators from code directory`);
    } catch (error) {
      logger.warn('Failed to load validators from code directory:', error);
    }

    // Load from ready directory
    try {
      const readyLoader = new PluginLoader({
        pluginDirectory: readyDir,
        allowedTypes: ['static', 'ai', 'hybrid', 'custom'],
        autoRegister: true,
        requireManifest: true
      });

      const readyValidators = await readyLoader.loadAll();
      validators.push(...readyValidators);
      logger.info(`Loaded ${readyValidators.length} validators from ready directory`);
    } catch (error) {
      logger.warn('Failed to load validators from ready directory:', error);
    }

    // If nothing loaded from directories, try loading individual plugins
    if (validators.length === 0) {
      try {
        const single = await loader.load(codeDir);
        validators = [single];
      } catch (e) {
        // ignore and proceed with empty validators
      }
    }

    logger.info(`Total loaded ${validators.length} validators`);

    // Register loaded validators with our registry
    for (const validator of validators) {
      await registry.register(validator);
    }
  } catch (error) {
    logger.error('Failed to load validators:', error);
    // Continue without validators - they can be loaded later
  }
}

export function getValidatorRegistry(): PluginRegistry {
  return registry;
}

// Instantiate validator classes for all registered plugins
export async function getValidatorInstances(): Promise<Validator[]> {
  const instances: Validator[] = [];
  if (!loaderRef) return instances;

  const plugins = registry.getAll();
  for (const plugin of plugins as any[]) {
    try {
      const Cls: any = await (loaderRef as any).getValidatorClass(plugin.id);
      if (Cls) {
        const instance = new Cls();
        // Basic sanity check: ensure required fields exist
        if (instance && typeof instance.validate === 'function') {
          instances.push(instance);
        }
      }
    } catch (e) {
      logger.warn(`Could not instantiate validator for ${plugin.name}:`, e);
    }
  }

  return instances;
}
