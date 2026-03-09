import { PluginLoader, PluginRegistry, Validator } from '@ai-validator/validator-sdk';
import { logger } from '../config/logger';
import path from 'path';

const registry = new PluginRegistry();
let loaderRef: PluginLoader | null = null;

export async function loadValidators(): Promise<void> {
  try {
    const monorepoRoot = process.cwd().endsWith(path.join('apps', 'api'))
      ? path.resolve(process.cwd(), '../..')
      : process.cwd();

    const codeDir = path.join(monorepoRoot, 'packages/validators/code');
    logger.info(`[Validators] Loading validators from: ${codeDir}`);
    
    const fs = await import('fs');
    const exists = fs.existsSync(codeDir);
    logger.info(`[Validators] Directory exists: ${exists}`);
    
    if (exists) {
      const entries = fs.readdirSync(codeDir, { withFileTypes: true });
      const dirs = entries.filter(e => e.isDirectory()).map(e => e.name);
      logger.info(`[Validators] Found directories: ${dirs.join(', ')}`);
    }
    
    const loader = new PluginLoader({
      pluginDirectory: codeDir,
      allowedTypes: ['static', 'ai', 'hybrid', 'custom'],
      autoRegister: true,
      requireManifest: true
    });

    loaderRef = loader;

    const validators = await loader.loadAll();

    logger.info(`[Validators] Total loaded ${validators.length} validators`);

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
  // MVP default: deterministic-first + a single primary AI reviewer (Claude).
  // Keep other validators loadable, but do not instantiate them by default.
  const allowedIds = new Set<string>([
    // Deterministic / local validators
    'eslint',
    'typescript-validator',
    'tree-sitter-validator',
    'dependency-cruiser-validator',
    // Primary AI validator (Claude)
    'anthropic-claude'
  ]);
  const allowedNames = new Set<string>([
    'eslint',
    'typescriptvalidator',
    'typescript validator',
    'treesittervalidator',
    'tree sitter validator',
    'dependency-cruiser-validator',
    'dependency cruiser validator',
    'anthropic-claude',
    'claude',
    'anthropic'
  ]);
  for (const plugin of plugins as any[]) {
    const pluginId = String(plugin.id ?? '').toLowerCase();
    const pluginName = String(plugin.name ?? '').toLowerCase();

    const isAllowed =
      allowedIds.has(pluginId) ||
      allowedNames.has(pluginName) ||
      // Allow any non-network validators by default (deterministic foundation)
      plugin?.manifest?.capabilities?.requiresNetwork !== true;

    if (!isAllowed) {
      logger.info(`Skipping non-MVP validator: ${plugin.name} (${plugin.id})`);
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
