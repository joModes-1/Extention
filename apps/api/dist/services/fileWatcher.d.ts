import { EventEmitter } from 'events';
export interface FileChangeEvent {
    type: 'add' | 'change' | 'unlink';
    filePath: string;
    timestamp: Date;
}
export interface WatcherConfig {
    paths: string[];
    ignored?: string[];
    persistent?: boolean;
    ignoreInitial?: boolean;
    awaitWriteFinish?: boolean | {
        stabilityThreshold: number;
        pollInterval: number;
    };
    depth?: number;
}
/**
 * File Watcher Service
 * Monitors file system changes for auto-validation
 */
export declare class FileWatcherService extends EventEmitter {
    private watcher;
    private isWatching;
    private watchedPaths;
    private changeQueue;
    private processTimer;
    private config;
    constructor();
    /**
     * Start watching files
     */
    start(config?: Partial<WatcherConfig>): Promise<void>;
    /**
     * Stop watching files
     */
    stop(): Promise<void>;
    /**
     * Add paths to watch
     */
    addPaths(paths: string[]): void;
    /**
     * Remove paths from watch
     */
    removePaths(paths: string[]): void;
    /**
     * Set up event handlers for the watcher
     */
    private setupEventHandlers;
    /**
     * Handle file change event
     */
    private handleFileChange;
    /**
     * Process queued file changes
     */
    private processChangeQueue;
    /**
     * Check if file is a code file
     */
    private isCodeFile;
    /**
     * Get watcher status
     */
    getStatus(): {
        isWatching: boolean;
        watchedPaths: number;
        queuedChanges: number;
    };
    /**
     * Get watched paths
     */
    getWatchedPaths(): string[];
}
export declare const fileWatcher: FileWatcherService;
//# sourceMappingURL=fileWatcher.d.ts.map