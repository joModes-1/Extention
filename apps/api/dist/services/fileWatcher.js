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
exports.fileWatcher = exports.FileWatcherService = void 0;
const path = __importStar(require("path"));
const fs = __importStar(require("fs/promises"));
const events_1 = require("events");
const logger_1 = require("../config/logger");
const WorkspaceGraphManager_1 = require("./WorkspaceGraphManager");
// chokidar is ESM-only, lazy load it
let chokidar = null;
async function loadChokidar() {
    if (!chokidar) {
        chokidar = await Promise.resolve().then(() => __importStar(require('chokidar')));
    }
    return chokidar;
}
/**
 * File Watcher Service
 * Monitors file system changes for auto-validation
 */
class FileWatcherService extends events_1.EventEmitter {
    watcher = null;
    isWatching = false;
    watchedPaths = new Set();
    changeQueue = [];
    processTimer = null;
    config = {
        paths: [],
        ignored: [
            '**/node_modules/**',
            '**/.git/**',
            '**/dist/**',
            '**/build/**',
            '**/*.log',
            '**/.DS_Store'
        ],
        persistent: true,
        ignoreInitial: true,
        awaitWriteFinish: {
            stabilityThreshold: 500,
            pollInterval: 100
        },
        depth: 10
    };
    constructor() {
        super();
        logger_1.logger.info('FileWatcherService initialized');
    }
    /**
     * Start watching files
     */
    async start(config) {
        if (this.isWatching) {
            logger_1.logger.warn('File watcher is already running');
            return;
        }
        // Merge config
        if (config) {
            this.config = { ...this.config, ...config };
        }
        if (this.config.paths.length === 0) {
            logger_1.logger.warn('No paths to watch');
            return;
        }
        try {
            logger_1.logger.info('Starting file watcher...', {
                paths: this.config.paths,
                ignored: this.config.ignored
            });
            // Load chokidar dynamically (ESM-only)
            const chokidarModule = await loadChokidar();
            // Create watcher
            this.watcher = chokidarModule.watch(this.config.paths, {
                ignored: this.config.ignored,
                persistent: this.config.persistent,
                ignoreInitial: this.config.ignoreInitial,
                awaitWriteFinish: this.config.awaitWriteFinish,
                depth: this.config.depth
            });
            // Set up event handlers
            this.setupEventHandlers();
            // Wait for ready
            await new Promise((resolve) => {
                this.watcher.on('ready', () => {
                    this.isWatching = true;
                    logger_1.logger.info('File watcher is ready');
                    resolve();
                });
            });
            // Track watched paths
            const watched = this.watcher.getWatched();
            for (const dir in watched) {
                watched[dir].forEach(file => {
                    this.watchedPaths.add(path.join(dir, file));
                });
            }
            logger_1.logger.info(`Watching ${this.watchedPaths.size} files`);
        }
        catch (error) {
            logger_1.logger.error('Failed to start file watcher:', error);
            throw error;
        }
    }
    /**
     * Stop watching files
     */
    async stop() {
        if (!this.isWatching) {
            logger_1.logger.warn('File watcher is not running');
            return;
        }
        try {
            logger_1.logger.info('Stopping file watcher...');
            if (this.watcher) {
                await this.watcher.close();
                this.watcher = null;
            }
            if (this.processTimer) {
                clearTimeout(this.processTimer);
                this.processTimer = null;
            }
            this.isWatching = false;
            this.watchedPaths.clear();
            this.changeQueue = [];
            logger_1.logger.info('File watcher stopped');
        }
        catch (error) {
            logger_1.logger.error('Failed to stop file watcher:', error);
            throw error;
        }
    }
    /**
     * Add paths to watch
     */
    addPaths(paths) {
        if (!this.watcher) {
            logger_1.logger.warn('Cannot add paths - watcher not running');
            return;
        }
        this.watcher.add(paths);
        paths.forEach(p => this.watchedPaths.add(p));
        logger_1.logger.info(`Added ${paths.length} paths to watcher`);
    }
    /**
     * Remove paths from watch
     */
    removePaths(paths) {
        if (!this.watcher) {
            logger_1.logger.warn('Cannot remove paths - watcher not running');
            return;
        }
        this.watcher.unwatch(paths);
        paths.forEach(p => this.watchedPaths.delete(p));
        logger_1.logger.info(`Removed ${paths.length} paths from watcher`);
    }
    /**
     * Set up event handlers for the watcher
     */
    setupEventHandlers() {
        if (!this.watcher)
            return;
        // File added
        this.watcher.on('add', (filePath) => {
            this.handleFileChange('add', filePath);
        });
        // File changed
        this.watcher.on('change', (filePath) => {
            this.handleFileChange('change', filePath);
        });
        // File deleted
        this.watcher.on('unlink', (filePath) => {
            this.handleFileChange('unlink', filePath);
        });
        // Error handling
        this.watcher.on('error', (error) => {
            logger_1.logger.error('File watcher error:', error);
            this.emit('error', error);
        });
    }
    /**
     * Handle file change event
     */
    async handleFileChange(type, filePath) {
        // Filter out non-code files
        if (!this.isCodeFile(filePath)) {
            return;
        }
        // Update workspace graph for incremental tracking
        const workspaceGraphManager = (0, WorkspaceGraphManager_1.getWorkspaceGraphManager)(process.cwd());
        if (type === 'unlink') {
            workspaceGraphManager.removeFile(filePath);
            logger_1.logger.info('File removed from workspace graph via watcher', { filePath });
        }
        else if (type === 'add' || type === 'change') {
            try {
                const content = await fs.readFile(filePath, 'utf-8');
                await workspaceGraphManager.updateFile(filePath, content);
                logger_1.logger.info('Workspace graph updated via file watcher', {
                    filePath,
                    changeType: type,
                    totalFiles: workspaceGraphManager.getGraphSummary().totalFiles
                });
            }
            catch (err) {
                logger_1.logger.error('Failed to update workspace graph', { filePath, error: err.message });
            }
        }
        const event = {
            type,
            filePath,
            timestamp: new Date()
        };
        // Add to queue
        this.changeQueue.push(event);
        // Debounce processing
        if (this.processTimer) {
            clearTimeout(this.processTimer);
        }
        this.processTimer = setTimeout(() => {
            this.processChangeQueue();
        }, 500);
    }
    /**
     * Process queued file changes
     */
    processChangeQueue() {
        if (this.changeQueue.length === 0)
            return;
        const events = [...this.changeQueue];
        this.changeQueue = [];
        // Group by file
        const fileGroups = new Map();
        events.forEach(event => {
            if (!fileGroups.has(event.filePath)) {
                fileGroups.set(event.filePath, []);
            }
            fileGroups.get(event.filePath).push(event);
        });
        // Emit consolidated events
        fileGroups.forEach((events, filePath) => {
            // Only emit the last event for each file
            const lastEvent = events[events.length - 1];
            logger_1.logger.debug(`File ${lastEvent.type}: ${filePath}`);
            this.emit('fileChange', lastEvent);
        });
    }
    /**
     * Check if file is a code file
     */
    isCodeFile(filePath) {
        const codeExtensions = [
            '.js', '.jsx', '.ts', '.tsx',
            '.py', '.java', '.go', '.rs',
            '.cpp', '.c', '.cs', '.php',
            '.rb', '.swift', '.kt', '.scala',
            '.vue', '.svelte'
        ];
        const ext = path.extname(filePath).toLowerCase();
        return codeExtensions.includes(ext);
    }
    /**
     * Get watcher status
     */
    getStatus() {
        return {
            isWatching: this.isWatching,
            watchedPaths: this.watchedPaths.size,
            queuedChanges: this.changeQueue.length
        };
    }
    /**
     * Get watched paths
     */
    getWatchedPaths() {
        return Array.from(this.watchedPaths);
    }
}
exports.FileWatcherService = FileWatcherService;
// Export singleton instance
exports.fileWatcher = new FileWatcherService();
//# sourceMappingURL=fileWatcher.js.map