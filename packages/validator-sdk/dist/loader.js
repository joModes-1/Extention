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
Object.defineProperty(exports, "__esModule", { value: true });
exports.PluginLoader = void 0;
const fs_1 = require("fs");
const path = __importStar(require("path"));
const url_1 = require("url");
const logger_1 = require("./logger");
class PluginLoader {
    plugins = new Map();
    validators = new Map();
    cache = {};
    health = new Map();
    dependencies = new Map();
    options;
    loadPromises = new Map();
    constructor(options = {}) {
        this.options = {
            pluginDirectory: options.pluginDirectory || './plugins',
            sandboxed: options.sandboxed || false,
            allowedTypes: options.allowedTypes || ['static', 'ai', 'hybrid', 'custom'],
            autoRegister: options.autoRegister ?? true,
            requireManifest: options.requireManifest ?? true,
            cacheEnabled: options.cacheEnabled ?? true,
            maxPlugins: options.maxPlugins ?? 100,
            timeout: options.timeout ?? 30000,
            installDeps: options.installDeps ?? false
        };
    }
    /**
     * Load a plugin from source path or npm package
     */
    async load(source) {
        try {
            // Check cache first
            if (this.options.cacheEnabled && this.cache[source]) {
                const cached = this.cache[source];
                cached.loadCount++;
                logger_1.logger.info(`Loaded plugin ${source} from cache`);
                return cached.plugin;
            }
            // Prevent concurrent loading of same plugin
            if (this.loadPromises.has(source)) {
                return await this.loadPromises.get(source);
            }
            const loadPromise = this.performLoad(source);
            this.loadPromises.set(source, loadPromise);
            const plugin = await loadPromise;
            this.loadPromises.delete(source);
            // Cache the loaded plugin
            if (this.options.cacheEnabled) {
                this.cache[source] = {
                    plugin,
                    lastLoaded: Date.now(),
                    loadCount: 1,
                    averageLoadTime: Date.now() - Date.now() // Would track actual load time
                };
            }
            return plugin;
        }
        catch (error) {
            throw new Error(`Failed to load plugin from ${source}: ${error}`);
        }
    }
    /**
     * Perform the actual loading logic
     */
    async performLoad(source) {
        const startTime = Date.now();
        try {
            // Check if source is a file path or npm package
            const isFilePath = await this.isValidPath(source);
            if (isFilePath) {
                return await this.loadFromPath(source);
            }
            else {
                return await this.loadFromPackage(source);
            }
        }
        finally {
            const loadTime = Date.now() - startTime;
            logger_1.logger.debug(`Plugin ${source} loaded in ${loadTime}ms`);
        }
    }
    /**
     * Load all plugins from the plugin directory
     */
    async loadAll() {
        const plugins = [];
        const pluginDir = this.options.pluginDirectory;
        try {
            // Check if directory exists
            await fs_1.promises.access(pluginDir);
            const entries = await fs_1.promises.readdir(pluginDir, { withFileTypes: true });
            for (const entry of entries) {
                if (entry.isDirectory()) {
                    try {
                        const pluginPath = path.join(pluginDir, entry.name);
                        const plugin = await this.load(pluginPath);
                        plugins.push(plugin);
                    }
                    catch (error) {
                        logger_1.logger.warn(`Failed to load plugin from ${entry.name}:`, error);
                        // If top-level folder isn't a direct plugin, attempt to load subdirectories as plugins
                        try {
                            const parentPath = path.join(pluginDir, entry.name);
                            const subEntries = await fs_1.promises.readdir(parentPath, { withFileTypes: true });
                            for (const subEntry of subEntries) {
                                if (subEntry.isDirectory()) {
                                    const subPluginPath = path.join(parentPath, subEntry.name);
                                    try {
                                        const subPlugin = await this.load(subPluginPath);
                                        plugins.push(subPlugin);
                                    }
                                    catch (subErr) {
                                        logger_1.logger.warn(`Failed to load sub-plugin from ${entry.name}/${subEntry.name}:`, subErr);
                                    }
                                }
                            }
                        }
                        catch (subdirErr) {
                            // ignore
                        }
                    }
                }
            }
        }
        catch (error) {
            logger_1.logger.warn(`Plugin directory ${pluginDir} not found or inaccessible`);
        }
        return plugins;
    }
    /**
     * Load plugin from file system path
     */
    async loadFromPath(pluginPath) {
        const manifestPath = path.join(pluginPath, 'manifest.json');
        const indexPath = path.join(pluginPath, 'index.js');
        const tsIndexPath = path.join(pluginPath, 'index.ts');
        const packageJsonPath = path.join(pluginPath, 'package.json');
        // Determine manifest (support missing manifest when requireManifest=false)
        let manifest = null;
        const manifestExists = await this.fileExists(manifestPath);
        if (this.options.requireManifest) {
            if (!manifestExists) {
                throw new Error(`Manifest file not found: ${manifestPath}`);
            }
        }
        if (manifestExists) {
            try {
                const manifestContent = await fs_1.promises.readFile(manifestPath, 'utf-8');
                manifest = JSON.parse(manifestContent);
            }
            catch (error) {
                throw new Error(`Invalid manifest file: ${error}`);
            }
        }
        else if (!this.options.requireManifest) {
            // Build a fallback manifest using package.json or sensible defaults
            manifest = await this.buildFallbackManifest(pluginPath, packageJsonPath, indexPath);
        }
        if (!manifest) {
            throw new Error('Invalid manifest file: Manifest is required but not found');
        }
        // Validate manifest
        this.validateManifest(manifest);
        // Check if plugin is allowed
        if (!this.options.allowedTypes.includes(manifest.type)) {
            throw new Error(`Plugin type ${manifest.type} not allowed`);
        }
        // Load dependencies
        await this.loadDependencies(pluginPath, packageJsonPath, manifest.id);
        // Create plugin object
        const plugin = {
            id: manifest.id,
            name: manifest.name,
            version: manifest.version,
            type: manifest.type,
            supportedLanguages: [], // Would be derived from validator
            supportedFileTypes: [], // Would be derived from validator
            capabilities: manifest.capabilities,
            metadata: {
                description: `Plugin loaded from ${pluginPath}`,
                author: 'Unknown'
            }
        };
        // Store plugin and validator class
        this.plugins.set(plugin.id, plugin);
        // Load validator class if available
        try {
            const validatorClass = await this.loadValidatorClass(pluginPath);
            if (validatorClass) {
                this.validators.set(plugin.id, validatorClass);
            }
        }
        catch (error) {
            logger_1.logger.warn(`Could not load validator class for ${plugin.name}. This validator will be skipped.`, error);
        }
        return plugin;
    }
    /**
     * Load plugin from npm package
     */
    async loadFromPackage(packageName) {
        try {
            // Check if package is installed locally
            const localPath = path.join(process.cwd(), 'node_modules', packageName);
            const isLocal = await this.isValidPath(localPath);
            if (isLocal) {
                return await this.loadFromPath(localPath);
            }
            // Try to dynamically install and load
            await this.installPackage(packageName);
            return await this.loadFromPath(path.join(process.cwd(), 'node_modules', packageName));
        }
        catch (error) {
            throw new Error(`Failed to load package ${packageName}: ${error}`);
        }
    }
    /**
     * Install npm package
     */
    async installPackage(packageName) {
        return new Promise((resolve, reject) => {
            const { exec } = require('child_process');
            exec(`npm install ${packageName}`, { timeout: this.options.timeout }, (error) => {
                if (error) {
                    reject(new Error(`Failed to install package ${packageName}: ${error.message}`));
                }
                else {
                    resolve();
                }
            });
        });
    }
    /**
     * Load dependencies for a plugin
     */
    async loadDependencies(pluginPath, packageJsonPath, pluginId) {
        // Skip dependency installation unless explicitly enabled
        if (!this.options.installDeps) {
            logger_1.logger.warn(`Skipping dependency installation for ${pluginId ?? pluginPath} (installDeps=false)`);
            return;
        }
        try {
            const packageJsonContent = await fs_1.promises.readFile(packageJsonPath, 'utf-8');
            const packageJson = JSON.parse(packageJsonContent);
            const dependencies = packageJson.dependencies || {};
            const peerDependencies = packageJson.peerDependencies || {};
            const allDeps = [
                ...Object.entries(dependencies).map(([name, version]) => ({ name, version: version })),
                ...Object.entries(peerDependencies).map(([name, version]) => ({
                    name,
                    version: version,
                    optional: true
                }))
            ];
            if (allDeps.length > 0) {
                this.dependencies.set(pluginPath, allDeps);
                // Install dependencies
                for (const dep of allDeps) {
                    try {
                        await this.installPackage(dep.name);
                    }
                    catch (error) {
                        if (!dep.optional) {
                            throw error;
                        }
                    }
                }
            }
        }
        catch (error) {
            logger_1.logger.warn(`Could not load dependencies for ${pluginPath}:`, error);
        }
    }
    /**
     * Load validator class from plugin path
     */
    async loadValidatorClass(pluginPath) {
        const indexPath = path.join(pluginPath, 'index.js');
        const tsIndexPath = path.join(pluginPath, 'index.ts');
        const mainPath = path.join(pluginPath, 'dist', 'index.js');
        // Try TypeScript file first
        if (await this.fileExists(tsIndexPath)) {
            // In a real implementation, this would compile TypeScript
            // For now, assume it's already compiled
        }
        // Try main file from manifest
        const manifestPath = path.join(pluginPath, 'manifest.json');
        try {
            const manifestContent = await fs_1.promises.readFile(manifestPath, 'utf-8');
            const manifest = JSON.parse(manifestContent);
            if (manifest.main) {
                const mainFilePath = path.join(pluginPath, manifest.main);
                if (await this.fileExists(mainFilePath)) {
                    return await this.dynamicImport(mainFilePath);
                }
            }
        }
        catch (error) {
            // Continue with other methods
        }
        // Try JavaScript file
        if (await this.fileExists(indexPath)) {
            return await this.dynamicImport(indexPath);
        }
        // Try dist file
        if (await this.fileExists(mainPath)) {
            return await this.dynamicImport(mainPath);
        }
        throw new Error(`No validator file found in ${pluginPath}`);
    }
    /**
     * Build a fallback manifest when none is present and requireManifest=false
     */
    async buildFallbackManifest(pluginPath, packageJsonPath, indexPath) {
        let pkg = null;
        try {
            if (await this.fileExists(packageJsonPath)) {
                const packageJsonContent = await fs_1.promises.readFile(packageJsonPath, 'utf-8');
                pkg = JSON.parse(packageJsonContent);
            }
        }
        catch {
            // ignore package.json parse errors
        }
        const nameFromPath = path.basename(pluginPath);
        const id = pkg?.name || nameFromPath;
        const version = (typeof pkg?.version === 'string' && pkg.version.match(/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?(?:\+[a-zA-Z0-9.-]+)?$/))
            ? pkg.version
            : '0.1.0';
        // Determine main entry
        let main = (typeof pkg?.main === 'string' && pkg.main) ? pkg.main : 'index.js';
        // If index.js isn't present, try dist/index.js
        if (!(await this.fileExists(path.join(pluginPath, main)))) {
            if (await this.fileExists(indexPath)) {
                main = 'index.js';
            }
            else if (await this.fileExists(path.join(pluginPath, 'dist', 'index.js'))) {
                main = path.join('dist', 'index.js');
            }
        }
        const manifest = {
            id,
            name: id,
            version,
            main,
            type: 'custom',
            capabilities: {
                incremental: true,
                batch: true,
                streaming: false,
                quickFix: true,
                contextAware: true,
                privacyCompliant: true,
                offlineCapable: true,
                requiresNetwork: false
            }
        };
        // Validate to ensure it meets requirements
        this.validateManifest(manifest);
        return manifest;
    }
    /**
     * Dynamic import with sandboxing
     */
    async dynamicImport(filePath) {
        try {
            if (this.options.sandboxed) {
                // Create a sandboxed context
                const vm = require('vm');
                const fs = require('fs');
                const code = await fs.promises.readFile(filePath, 'utf-8');
                const sandbox = { exports: {}, module: { exports: {} }, require: this.createSandboxRequire() };
                vm.createContext(sandbox);
                vm.runInContext(code, sandbox);
                return sandbox.module.exports || sandbox.exports;
            }
            else {
                // tsc compiles `await import(x)` to `require(x)` under CommonJS targets, and
                // require() does NOT accept file:// URLs — passing one yields
                // "Cannot find module 'file://...'". Pass a raw filesystem path, decoding any
                // existing file:// prefix (URL-encoded spaces like %20 → space).
                let importPath = filePath;
                if (importPath.startsWith('file://')) {
                    importPath = (0, url_1.fileURLToPath)(importPath);
                }
                // require() is used because validator plugins are CommonJS (`module.exports = Class`).
                // Using await import() would force ESM semantics and the existing
                // `module.default || module[Object.keys(module)[0]]` unwrap was fragile
                // (could return `__esModule: true` for ESM-interop wrapped CJS).
                // eslint-disable-next-line @typescript-eslint/no-var-requires
                const loaded = require(importPath);
                // CJS: module.exports = Class → loaded === Class
                // ESM-interop: loaded === { default: Class }
                return (loaded && loaded.default) ? loaded.default : loaded;
            }
        }
        catch (error) {
            throw new Error(`Failed to import validator from ${filePath}: ${error}`);
        }
    }
    /**
     * Create sandboxed require function
     */
    createSandboxRequire() {
        const allowedModules = ['path', 'fs', 'util', 'events'];
        return (moduleName) => {
            if (!allowedModules.includes(moduleName)) {
                throw new Error(`Module ${moduleName} not allowed in sandbox`);
            }
            return require(moduleName);
        };
    }
    /**
     * Validate plugin manifest
     */
    validateManifest(manifest) {
        if (!manifest.name) {
            throw new Error('Plugin manifest missing name');
        }
        if (!manifest.version) {
            throw new Error('Plugin manifest missing version');
        }
        if (!manifest.type) {
            throw new Error('Plugin manifest missing type');
        }
        if (!manifest.capabilities) {
            throw new Error('Plugin manifest missing capabilities');
        }
        // Validate version format (semantic versioning)
        const versionRegex = /^\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?(\+[a-zA-Z0-9.-]+)?$/;
        if (!versionRegex.test(manifest.version)) {
            throw new Error(`Invalid version format: ${manifest.version}`);
        }
        // Validate capabilities
        const requiredCapabilities = ['incremental', 'batch', 'streaming', 'quickFix', 'contextAware', 'privacyCompliant', 'offlineCapable'];
        for (const capability of requiredCapabilities) {
            if (!(capability in manifest.capabilities)) {
                throw new Error(`Plugin manifest missing capability: ${capability}`);
            }
        }
    }
    /**
     * Check if path exists
     */
    async fileExists(filePath) {
        try {
            await fs_1.promises.access(filePath);
            return true;
        }
        catch {
            return false;
        }
    }
    /**
     * Check if path is valid
     */
    async isValidPath(source) {
        try {
            await fs_1.promises.access(source);
            return true;
        }
        catch {
            return false;
        }
    }
    /**
     * Unload a plugin
     */
    async unload(pluginId) {
        this.plugins.delete(pluginId);
        this.validators.delete(pluginId);
        this.health.delete(pluginId);
        if (this.options.cacheEnabled) {
            delete this.cache[pluginId];
        }
    }
    /**
     * Check if plugin is loaded
     */
    isLoaded(pluginId) {
        return this.plugins.has(pluginId);
    }
    /**
     * Reload a plugin
     */
    async reload(pluginId) {
        const plugin = this.plugins.get(pluginId);
        if (plugin) {
            await this.unload(pluginId);
            // Reload would require knowing the original source
            // For now, just re-validate the plugin
        }
    }
    /**
     * Get validator class for a plugin
     */
    async getValidatorClass(pluginId) {
        const validatorClass = this.validators.get(pluginId);
        if (!validatorClass) {
            throw new Error(`No validator class found for plugin ${pluginId}`);
        }
        return validatorClass;
    }
    /**
     * Discover available plugins
     */
    async discoverPlugins() {
        const plugins = [];
        try {
            const entries = await fs_1.promises.readdir(this.options.pluginDirectory, { withFileTypes: true });
            for (const entry of entries) {
                if (entry.isDirectory()) {
                    plugins.push(entry.name);
                }
            }
        }
        catch (error) {
            // Directory doesn't exist or can't be read
        }
        return plugins;
    }
    /**
     * Get all loaded plugins
     */
    getPlugins() {
        return Array.from(this.plugins.values());
    }
    /**
     * Get plugin by ID
     */
    getPlugin(pluginId) {
        return this.plugins.get(pluginId);
    }
    /**
     * Get plugin statistics
     */
    getStats() {
        const byType = {};
        for (const plugin of this.plugins.values()) {
            byType[plugin.type] = (byType[plugin.type] || 0) + 1;
        }
        return {
            total: this.plugins.size,
            byType,
            cache: this.cache
        };
    }
    /**
     * Check plugin health
     */
    async checkHealth(pluginId) {
        const plugin = this.plugins.get(pluginId);
        if (!plugin) {
            throw new Error(`Plugin ${pluginId} not found`);
        }
        const health = {
            status: 'healthy',
            lastCheck: Date.now(),
            issues: [],
            metrics: {
                loadTime: this.cache[pluginId]?.averageLoadTime || 0,
                memoryUsage: 0, // Would measure actual memory usage
                errorRate: 0 // Would track error rate
            }
        };
        // Check validator class
        const validatorClass = this.validators.get(pluginId);
        if (!validatorClass) {
            health.status = 'degraded';
            health.issues.push('No validator class loaded');
        }
        // Check dependencies
        const deps = this.dependencies.get(pluginId);
        if (deps && deps.length > 0) {
            // Would check if dependencies are satisfied
        }
        this.health.set(pluginId, health);
        return health;
    }
    /**
     * Get all plugin health
     */
    async getAllHealth() {
        const healthMap = new Map();
        for (const pluginId of this.plugins.keys()) {
            try {
                const health = await this.checkHealth(pluginId);
                healthMap.set(pluginId, health);
            }
            catch (error) {
                healthMap.set(pluginId, {
                    status: 'unhealthy',
                    lastCheck: Date.now(),
                    issues: [`Health check failed: ${error}`],
                    metrics: { loadTime: 0, memoryUsage: 0, errorRate: 1 }
                });
            }
        }
        return healthMap;
    }
    /**
     * Clear cache
     */
    clearCache() {
        this.cache = {};
        logger_1.logger.info('Plugin cache cleared');
    }
    /**
     * Get cache statistics
     */
    getCacheStats() {
        const totalLoads = Object.values(this.cache).reduce((sum, entry) => sum + entry.loadCount, 0);
        const cacheHits = Object.values(this.cache).reduce((sum, entry) => sum + (entry.loadCount - 1), 0);
        const hitRate = totalLoads > 0 ? cacheHits / totalLoads : 0;
        return {
            size: Object.keys(this.cache).length,
            hitRate,
            totalLoads
        };
    }
}
exports.PluginLoader = PluginLoader;
//# sourceMappingURL=loader.js.map