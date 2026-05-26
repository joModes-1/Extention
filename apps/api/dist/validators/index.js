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
        const fs = await Promise.resolve().then(() => __importStar(require('fs')));
        // Walk up from CWD looking for packages/validators/code so this resolves
        // correctly whether the process was launched from apps/api, apps/worker,
        // or anywhere else inside the monorepo. The previous logic only handled
        // apps/api explicitly and silently fell back to CWD for any other app —
        // which made the worker load 0 validators.
        const findMonorepoRoot = (start) => {
            let dir = path_1.default.resolve(start);
            while (true) {
                if (fs.existsSync(path_1.default.join(dir, 'packages', 'validators', 'code'))) {
                    return dir;
                }
                const parent = path_1.default.dirname(dir);
                if (parent === dir)
                    return start; // reached filesystem root, give up
                dir = parent;
            }
        };
        const monorepoRoot = findMonorepoRoot(process.cwd());
        const codeDir = path_1.default.join(monorepoRoot, 'packages/validators/code');
        logger_1.logger.info(`[Validators] Loading validators from: ${codeDir}`);
        const exists = fs.existsSync(codeDir);
        logger_1.logger.info(`[Validators] Directory exists: ${exists}`);
        if (exists) {
            const entries = fs.readdirSync(codeDir, { withFileTypes: true });
            const dirs = entries.filter(e => e.isDirectory()).map(e => e.name);
            logger_1.logger.info(`[Validators] Found directories: ${dirs.join(', ')}`);
        }
        else {
            logger_1.logger.error(`[Validators] CRITICAL: Validator directory NOT found at ${codeDir}`);
        }
        const loader = new validator_sdk_1.PluginLoader({
            pluginDirectory: codeDir,
            allowedTypes: ['static', 'ai', 'hybrid', 'custom'],
            autoRegister: true,
            requireManifest: true
        });
        loaderRef = loader;
        logger_1.logger.info('[Validators] Calling loader.loadAll()...');
        const validators = await loader.loadAll();
        logger_1.logger.info(`[Validators] Total loaded ${validators.length} validators`);
        // Log each loaded validator
        for (const validator of validators) {
            logger_1.logger.info(`🔍 Found validator: ${validator.name || 'unnamed'} (ID: ${validator.id || 'no-id'})`);
        }
        if (validators.length === 0) {
            logger_1.logger.warn('[Validators] NO VALIDATORS LOADED! Check if packages are built and directory structure is correct.');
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
    // AI-only mode: only run the AI validator (Claude), skip all deterministic validators
    const allowedIds = new Set([
        // Primary AI validator only (Claude)
        'anthropic-claude',
        'claude-validator',
        'claude-validator-id',
        'claude'
    ]);
    const allowedNames = new Set([
        'anthropic-claude',
        'claude',
        'anthropic',
        'claude-validator',
        'claude validator'
    ]);
    for (const plugin of plugins) {
        const pluginId = String(plugin.id ?? '').toLowerCase();
        const pluginName = String(plugin.name ?? '').toLowerCase();
        const isAllowed = allowedIds.has(pluginId) ||
            allowedNames.has(pluginName);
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