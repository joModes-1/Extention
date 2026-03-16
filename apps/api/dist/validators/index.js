"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.loadValidators = loadValidators;
exports.getValidatorRegistry = getValidatorRegistry;
exports.getValidatorInstances = getValidatorInstances;
const validator_sdk_1 = require("@ai-validator/validator-sdk");
const logger_1 = require("../config/logger");
const path_1 = __importDefault(require("path"));
const registry = new validator_sdk_1.PluginRegistry();
let loaderRef = null;
async function loadValidators() {
    try {
        const monorepoRoot = process.cwd().endsWith(path_1.default.join('apps', 'api'))
            ? path_1.default.resolve(process.cwd(), '../..')
            : process.cwd();
        const codeDir = path_1.default.join(monorepoRoot, 'packages/validators/code');
        logger_1.logger.info(`[Validators] Loading validators from: ${codeDir}`);
        const fs = await Promise.resolve().then(() => __importStar(require('fs')));
        const exists = fs.existsSync(codeDir);
        logger_1.logger.info(`[Validators] Directory exists: ${exists}`);
        if (exists) {
            const entries = fs.readdirSync(codeDir, { withFileTypes: true });
            const dirs = entries.filter(e => e.isDirectory()).map(e => e.name);
            logger_1.logger.info(`[Validators] Found directories: ${dirs.join(', ')}`);
        }
        const loader = new validator_sdk_1.PluginLoader({
            pluginDirectory: codeDir,
            allowedTypes: ['static', 'ai', 'hybrid', 'custom'],
            autoRegister: true,
            requireManifest: true
        });
        loaderRef = loader;
        const validators = await loader.loadAll();
        logger_1.logger.info(`[Validators] Total loaded ${validators.length} validators`);
        // Log each loaded validator
        for (const validator of validators) {
            logger_1.logger.info(`🔍 Found validator: ${validator.name} (${validator.id})`);
        }
        // Register loaded validators with our registry
        for (const validator of validators) {
            await registry.register(validator);
        }
    }
    catch (error) {
        logger_1.logger.error('Failed to load validators:', error);
        // Continue without validators - they can be loaded later
    }
}
function getValidatorRegistry() {
    return registry;
}
// Instantiate validator classes for all registered plugins
async function getValidatorInstances() {
    const instances = [];
    if (!loaderRef)
        return instances;
    const plugins = registry.getAll();
    // MVP default: deterministic-first + a single primary AI reviewer (Claude).
    // Keep other validators loadable, but do not instantiate them by default.
    const allowedIds = new Set([
        // Deterministic / local validators
        'eslint',
        'typescript-validator',
        'tree-sitter-validator',
        'dependency-cruiser-validator',
        // Primary AI validator (Claude)
        'anthropic-claude'
    ]);
    const allowedNames = new Set([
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
    for (const plugin of plugins) {
        const pluginId = String(plugin.id ?? '').toLowerCase();
        const pluginName = String(plugin.name ?? '').toLowerCase();
        const isAllowed = allowedIds.has(pluginId) ||
            allowedNames.has(pluginName) ||
            // Allow any non-network validators by default (deterministic foundation)
            plugin?.manifest?.capabilities?.requiresNetwork !== true;
        if (!isAllowed) {
            logger_1.logger.info(`Skipping non-MVP validator: ${plugin.name} (${plugin.id})`);
            continue;
        }
        try {
            const Cls = await loaderRef.getValidatorClass(plugin.id);
            if (Cls) {
                const instance = new Cls();
                // Basic sanity check: ensure required fields exist
                if (instance && typeof instance.validate === 'function') {
                    instances.push(instance);
                }
            }
        }
        catch (e) {
            logger_1.logger.warn(`Could not instantiate validator for ${plugin.name}:`, e);
        }
    }
    return instances;
}
//# sourceMappingURL=index.js.map