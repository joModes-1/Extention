import type { FSWatcher } from 'chokidar';
import * as path from 'path';
import * as fs from 'fs/promises';
import { EventEmitter } from 'events';
import { logger } from '../config/logger';
import { getWorkspaceGraphManager } from './WorkspaceGraphManager';

// chokidar is ESM-only, lazy load it
let chokidar: typeof import('chokidar') | null = null;
async function loadChokidar() {
  if (!chokidar) {
    chokidar = await import('chokidar');
  }
  return chokidar;
}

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
  awaitWriteFinish?: boolean | { stabilityThreshold: number; pollInterval: number };
  depth?: number;
}

/**
 * File Watcher Service
 * Monitors file system changes for auto-validation
 */
export class FileWatcherService extends EventEmitter {
  private watcher: FSWatcher | null = null;
  private isWatching: boolean = false;
  private watchedPaths: Set<string> = new Set();
  private changeQueue: FileChangeEvent[] = [];
  private processTimer: NodeJS.Timeout | null = null;
  
  private config: WatcherConfig = {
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
    logger.info('FileWatcherService initialized');
  }

  /**
   * Start watching files
   */
  public async start(config?: Partial<WatcherConfig>): Promise<void> {
    if (this.isWatching) {
      logger.warn('File watcher is already running');
      return;
    }

    // Merge config
    if (config) {
      this.config = { ...this.config, ...config };
    }

    if (this.config.paths.length === 0) {
      logger.warn('No paths to watch');
      return;
    }

    try {
      logger.info('Starting file watcher...', {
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
        awaitWriteFinish: this.config.awaitWriteFinish as any,
        depth: this.config.depth
      });

      // Set up event handlers
      this.setupEventHandlers();
      
      // Wait for ready
      await new Promise<void>((resolve) => {
        this.watcher!.on('ready', () => {
          this.isWatching = true;
          logger.info('File watcher is ready');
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

      logger.info(`Watching ${this.watchedPaths.size} files`);
    } catch (error) {
      logger.error('Failed to start file watcher:', error);
      throw error;
    }
  }

  /**
   * Stop watching files
   */
  public async stop(): Promise<void> {
    if (!this.isWatching) {
      logger.warn('File watcher is not running');
      return;
    }

    try {
      logger.info('Stopping file watcher...');
      
      if (this.watcher) {
        await this.watcher.close();
        this.watcher = null;
      }

      if (this.processTimer) {
        clearTimeout(this.processTimer as any);
        this.processTimer = null;
      }

      this.isWatching = false;
      this.watchedPaths.clear();
      this.changeQueue = [];
      
      logger.info('File watcher stopped');
    } catch (error) {
      logger.error('Failed to stop file watcher:', error);
      throw error;
    }
  }

  /**
   * Add paths to watch
   */
  public addPaths(paths: string[]): void {
    if (!this.watcher) {
      logger.warn('Cannot add paths - watcher not running');
      return;
    }

    this.watcher.add(paths);
    paths.forEach(p => this.watchedPaths.add(p));
    
    logger.info(`Added ${paths.length} paths to watcher`);
  }

  /**
   * Remove paths from watch
   */
  public removePaths(paths: string[]): void {
    if (!this.watcher) {
      logger.warn('Cannot remove paths - watcher not running');
      return;
    }

    this.watcher.unwatch(paths);
    paths.forEach(p => this.watchedPaths.delete(p));
    
    logger.info(`Removed ${paths.length} paths from watcher`);
  }

  /**
   * Set up event handlers for the watcher
   */
  private setupEventHandlers(): void {
    if (!this.watcher) return;

    // File added
    this.watcher.on('add', (filePath: string) => {
      this.handleFileChange('add', filePath);
    });

    // File changed
    this.watcher.on('change', (filePath: string) => {
      this.handleFileChange('change', filePath);
    });

    // File deleted
    this.watcher.on('unlink', (filePath: string) => {
      this.handleFileChange('unlink', filePath);
    });

    // Error handling
    this.watcher.on('error', (error: unknown) => {
      logger.error('File watcher error:', error);
      this.emit('error', error);
    });
  }

  /**
   * Handle file change event
   */
  private async handleFileChange(type: 'add' | 'change' | 'unlink', filePath: string): Promise<void> {
    // Filter out non-code files
    if (!this.isCodeFile(filePath)) {
      return;
    }

    // Update workspace graph for incremental tracking
    const workspaceGraphManager = getWorkspaceGraphManager(process.cwd());
    
    if (type === 'unlink') {
      workspaceGraphManager.removeFile(filePath);
      logger.info('File removed from workspace graph via watcher', { filePath });
    } else if (type === 'add' || type === 'change') {
      try {
        const content = await fs.readFile(filePath, 'utf-8');
        await workspaceGraphManager.updateFile(filePath, content);
        logger.info('Workspace graph updated via file watcher', { 
          filePath, 
          changeType: type,
          totalFiles: workspaceGraphManager.getGraphSummary().totalFiles 
        });
      } catch (err) {
        logger.error('Failed to update workspace graph', { filePath, error: (err as Error).message });
      }
    }

    const event: FileChangeEvent = {
      type,
      filePath,
      timestamp: new Date()
    };

    // Add to queue
    this.changeQueue.push(event);

    // Debounce processing
    if (this.processTimer) {
      clearTimeout(this.processTimer as any);
    }

    this.processTimer = setTimeout(() => {
      this.processChangeQueue();
    }, 500);
  }

  /**
   * Process queued file changes
   */
  private processChangeQueue(): void {
    if (this.changeQueue.length === 0) return;

    const events = [...this.changeQueue];
    this.changeQueue = [];

    // Group by file
    const fileGroups = new Map<string, FileChangeEvent[]>();
    events.forEach(event => {
      if (!fileGroups.has(event.filePath)) {
        fileGroups.set(event.filePath, []);
      }
      fileGroups.get(event.filePath)!.push(event);
    });

    // Emit consolidated events
    fileGroups.forEach((events, filePath) => {
      // Only emit the last event for each file
      const lastEvent = events[events.length - 1];
      
      logger.debug(`File ${lastEvent.type}: ${filePath}`);
      this.emit('fileChange', lastEvent);
    });
  }

  /**
   * Check if file is a code file
   */
  private isCodeFile(filePath: string): boolean {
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
  public getStatus(): {
    isWatching: boolean;
    watchedPaths: number;
    queuedChanges: number;
  } {
    return {
      isWatching: this.isWatching,
      watchedPaths: this.watchedPaths.size,
      queuedChanges: this.changeQueue.length
    };
  }

  /**
   * Get watched paths
   */
  public getWatchedPaths(): string[] {
    return Array.from(this.watchedPaths);
  }
}

// Export singleton instance
export const fileWatcher = new FileWatcherService();
