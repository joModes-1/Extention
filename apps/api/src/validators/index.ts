import { PluginLoader, PluginRegistry, Validator } from '@ai-validator/validator-sdk';
import { logger } from '../config/logger';
import path from 'path';

const registry = new PluginRegistry();
let loaderRef: PluginLoader | null = null;

export async function loadValidators(): Promise<void> {
  try {
    const codeDir = path.join(__dirname, '../../../../packages/validators/code');
    const loader = new PluginLoader({
      pluginDirectory: codeDir,
      allowedTypes: ['static', 'ai', 'hybrid', 'custom'],
      autoRegister: true,
      requireManifest: true
    });

    loaderRef = loader;

    const validators = await loader.loadAll();

    logger.info(`Total loaded ${validators.length} validators`);

    // Log each loaded validator
    for (const validator of validators) {
      logger.info(`🔍 Found validator: ${(validator as any).name} (${(validator as any).id})`);
    }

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
  const disabledRaw = process.env.DISABLED_VALIDATORS;
  const blacklist: string[] = String(disabledRaw ?? '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  for (const plugin of plugins as any[]) {
    if (blacklist.includes(plugin.id)) {
      logger.warn(`🚫 Skipping blacklisted validator: ${plugin.name} (${plugin.id})`);
      continue;
    }
    if (blacklist.includes(plugin.name)) {
      logger.warn(`🚫 Skipping blacklisted validator: ${plugin.name} (${plugin.id})`);
      continue;
    }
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
