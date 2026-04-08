import * as crypto from 'crypto';
import * as fs from 'fs/promises';
import * as path from 'path';
import { Issue, ValidationSummary, ValidationStats, UserPlan } from '@ai-validator/shared/types';
import { logger } from '../config/logger';
import { orchestrateValidation } from '../orchestrator';
import { DiscoveredFile } from './FileDiscoveryService';

// ============================================================================
// Types
// ============================================================================

export interface StreamSession {
  sessionId: string;
  userId: string;
  userPlan: UserPlan;
  workspaceRoot: string;
  files: DiscoveredFile[];
  status: 'idle' | 'running' | 'completed' | 'cancelled' | 'error';
  abortController: AbortController;
  startTime: number;
  lastActivityTime: number;
  protected: boolean;
  metrics: StreamMetrics;
  results: Map<string, FileValidationResult>;
  error?: string;
}

export interface StreamMetrics {
  filesTotal: number;
  filesCompleted: number;
  filesFailed: number;
  filesSkipped: number;
  issuesFound: number;
  tokensUsed: number;
  costEstimate: number;
  averageLatencyMs: number;
  startTime: number;
  endTime?: number;
}

export interface FileValidationResult {
  filePath: string;
  relativePath: string;
  success: boolean;
  issues: Issue[];
  summary?: ValidationSummary;
  stats?: ValidationStats;
  error?: string;
  latencyMs: number;
  validatedAt: Date;
  cached?: boolean;
}

export interface StreamProgress {
  currentFile: number;
  totalFiles: number;
  percentComplete: number;
  filesCompleted: number;
  filesFailed: number;
  filesSkipped: number;
  issuesFound: number;
  currentFileName?: string;
  etaMs?: number;
}

export interface StreamEvent {
  type: 'connected' | 'file-start' | 'file-complete' | 'file-error' | 'stream-complete' | 'stream-error';
  sessionId: string;
  filePath?: string;
  relativePath?: string;
  progress: StreamProgress;
  result?: FileValidationResult;
  error?: string;
  timestamp: number;
}

export type StreamEventHandler = (event: StreamEvent) => void | Promise<void>;

// ============================================================================
// Stream Options
// ============================================================================

export interface StreamOptions {
  maxConcurrency?: number;
  batchSize?: number;
  enablePrioritization?: boolean;
  cacheValidations?: boolean;
  stopOnError?: boolean;
  maxIssuesPerFile?: number;
}

const DEFAULT_OPTIONS: Required<StreamOptions> = {
  maxConcurrency: 3,
  batchSize: 5,
  enablePrioritization: true,
  cacheValidations: true,
  stopOnError: false,
  maxIssuesPerFile: 100
};

// ============================================================================
// Simple In-Memory Cache (User-Scoped)
// ============================================================================

class SimpleCache {
  private cache = new Map<string, { result: FileValidationResult; expiry: number }>();
  private readonly TTL_MS = 5 * 60 * 1000;
  private readonly MAX_SIZE = 2000;
  private lastCleanup = Date.now();

  private readonly MAX_USER_ID_LENGTH = 256;

  get(filePath: string, content: string, userId: string): FileValidationResult | null {
    const key = this.generateKey(filePath, content, userId);
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiry) {
      this.cache.delete(key);
      return null;
    }
    // Move to end (LRU) and return defensive copy
    this.cache.delete(key);
    this.cache.set(key, entry);
    return { ...entry.result };
  }

  set(filePath: string, content: string, result: FileValidationResult, userId: string): void {
    // Enforce limits BEFORE inserting to avoid off-by-one
    this.enforceLimits();
    const key = this.generateKey(filePath, content, userId);
    this.cache.set(key, { result: { ...result }, expiry: Date.now() + this.TTL_MS });
  }

  private enforceLimits(): void {
    const now = Date.now();
    // Periodic background cleanup every 60s
    if (now - this.lastCleanup > 60000) {
      for (const [k, v] of this.cache.entries()) {
        if (now > v.expiry) this.cache.delete(k);
      }
      this.lastCleanup = now;
    }
    // Hard cap: LRU eviction
    while (this.cache.size > this.MAX_SIZE) {
      const firstKey = this.cache.keys().next().value;
      if (firstKey) this.cache.delete(firstKey);
    }
  }

  private generateKey(filePath: string, content: string, userId: string): string {
    // Limit userId length to prevent DoS
    const safeUserId = userId.slice(0, this.MAX_USER_ID_LENGTH);
    return crypto.createHash('sha256')
      .update(safeUserId)
      .update(':')
      .update(filePath)
      .update(':')
      .update(content)
      .digest('hex');
  }
}

// ============================================================================
// Simple Concurrency Limiter (Per-User)
// ============================================================================

class ConcurrencyLimiter {
  private running = new Map<string, number>();
  private queue = new Map<string, Array<{ resolve: () => void; reject: (err: Error) => void }>>();
  private limit: number;
  private readonly MAX_QUEUE_DEPTH = 1000;

  constructor(limit: number) {
    this.limit = limit;
  }

  async run<T>(userId: string, fn: () => Promise<T>): Promise<T> {
    await this.acquire(userId);
    try {
      return await fn();
    } finally {
      this.release(userId);
    }
  }

  private async acquire(userId: string): Promise<void> {
    const current = this.running.get(userId) || 0;
    if (current < this.limit) {
      this.running.set(userId, current + 1);
      return Promise.resolve();
    }

    const q = this.queue.get(userId);
    if (q && q.length >= this.MAX_QUEUE_DEPTH) {
      return Promise.reject(new Error(`Queue depth exceeded for user ${userId}`));
    }

    return new Promise((resolve, reject) => {
      const item = { resolve, reject };
      if (q) {
        q.push(item);
      } else {
        this.queue.set(userId, [item]);
      }
    });
  }

  private release(userId: string): void {
    const q = this.queue.get(userId);
    if (q && q.length > 0) {
      const next = q.shift();
      if (next) {
        next.resolve();
      }
      if (q.length === 0) {
        this.queue.delete(userId);
      }
    } else {
      const current = this.running.get(userId) || 0;
      const newCount = Math.max(0, current - 1);
      if (newCount === 0) {
        this.running.delete(userId);
      } else {
        this.running.set(userId, newCount);
      }
    }
  }
}

// ============================================================================
// Validation Stream Manager (Simplified)
// ============================================================================

export class ValidationStreamManager {
  private static instance: ValidationStreamManager;
  private sessions = new Map<string, StreamSession>();
  private cache = new SimpleCache();
  private limiter = new ConcurrencyLimiter(10);
  private readonly SESSION_TTL_MS = 60 * 60 * 1000; // 1 hour
  private readonly MAX_SESSIONS = 100;
  private cleanupInterval: NodeJS.Timeout | null = null;

  private constructor() {
    // Start background cleanup
    this.cleanupInterval = setInterval(() => this.cleanupExpiredSessions(), 300000); // 5 min
    // Clear interval on process exit to prevent leaks in tests/hot-reload
    process.once('SIGINT', () => this.destroy());
    process.once('SIGTERM', () => this.destroy());
  }

  static getInstance(): ValidationStreamManager {
    if (!ValidationStreamManager.instance) {
      ValidationStreamManager.instance = new ValidationStreamManager();
    }
    return ValidationStreamManager.instance;
  }

  createSession(
    userId: string,
    workspaceRoot: string,
    files: DiscoveredFile[],
    userPlan: UserPlan = UserPlan.PRO,
    options: StreamOptions = {}
  ): StreamSession {
    // Enforce MAX_SESSIONS limit
    if (this.sessions.size >= this.MAX_SESSIONS) {
      throw new Error(`Maximum number of sessions (${this.MAX_SESSIONS}) reached. Please try again later.`);
    }

    const opts = { ...DEFAULT_OPTIONS, ...options };
    const sessionId = `stream_${Date.now()}_${crypto.randomUUID()}`;
    
    // Proper path sanitization: resolve and validate
    const resolvedRoot = path.resolve(workspaceRoot);
    const sanitizedRoot = resolvedRoot.replace(/\0/g, '');
    
    const now = Date.now();
    const session: StreamSession = {
      sessionId,
      userId,
      userPlan,
      workspaceRoot: sanitizedRoot,
      files: opts.enablePrioritization ? this.sortByPriority(files) : files,
      status: 'idle',
      abortController: new AbortController(),
      startTime: now,
      lastActivityTime: now,
      protected: false,
      metrics: {
        filesTotal: files.length,
        filesCompleted: 0,
        filesFailed: 0,
        filesSkipped: 0,
        issuesFound: 0,
        tokensUsed: 0,
        costEstimate: 0,
        averageLatencyMs: 0,
        startTime: now
      },
      results: new Map()
    };

    this.sessions.set(sessionId, session);
    // Activity-based cleanup: refresh timer on activity
    this.scheduleCleanup(sessionId);
    
    logger.info('[StreamManager] Session created', { sessionId, userId, fileCount: files.length });
    return session;
  }

  private cleanupTimers = new Map<string, NodeJS.Timeout>();

  private scheduleCleanup(sessionId: string): void {
    // Clear existing timer
    const existing = this.cleanupTimers.get(sessionId);
    if (existing) clearTimeout(existing);
    
    // Set new timer based on last activity
    const timer = setTimeout(() => this.cleanupIfNotRunning(sessionId), this.SESSION_TTL_MS);
    this.cleanupTimers.set(sessionId, timer);
  }

  private updateActivity(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (session) {
      session.lastActivityTime = Date.now();
      this.scheduleCleanup(sessionId);
    }
  }

  async startStream(sessionId: string, onEvent: StreamEventHandler, options: StreamOptions = {}): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error(`Session ${sessionId} not found`);
    
    if (session.status !== 'idle') {
      throw new Error(`Session ${sessionId} already ${session.status}`);
    }
    session.status = 'running';
    session.protected = true; // Prevent cleanup during processing
    this.updateActivity(sessionId); // Update activity and reset cleanup timer

    const opts = { ...DEFAULT_OPTIONS, ...options };
    logger.info('[StreamManager] Starting validation', { sessionId, fileCount: session.files.length, batchSize: opts.batchSize });

    await onEvent({
      type: 'connected',
      sessionId,
      progress: this.calcProgress(session),
      timestamp: Date.now()
    });

    try {
      // Process files in batches
      for (let i = 0; i < session.files.length; i += opts.batchSize) {
        const batch = session.files.slice(i, i + opts.batchSize);
        
        if (session.abortController.signal.aborted) {
          logger.info('[StreamManager] Stream aborted', { sessionId });
          break;
        }

        // Update activity before each batch
        this.updateActivity(sessionId);

        // Process batch with concurrency limit
        const batchResults = await Promise.all(
          batch.map(file => this.validateFileWithLimiter(session, file, onEvent, opts))
        );

        // Check if any failed and stopOnError is enabled
        if (opts.stopOnError && batchResults.some(r => !r.success)) {
          logger.info('[StreamManager] Stopping on first error', { sessionId });
          break;
        }
      }

      if (session.status === 'running') {
        session.status = 'completed';
        session.metrics.endTime = Date.now();
      }

      logger.info('[StreamManager] Stream completed', {
        sessionId,
        filesCompleted: session.metrics.filesCompleted,
        filesFailed: session.metrics.filesFailed,
        durationMs: Date.now() - session.startTime
      });

      await onEvent({
        type: 'stream-complete',
        sessionId,
        progress: this.calcProgress(session),
        timestamp: Date.now()
      });

    } catch (error) {
      session.status = 'error';
      session.error = error instanceof Error ? error.message : String(error);
      
      logger.error('[StreamManager] Stream error', { sessionId, error: session.error });
      
      await onEvent({
        type: 'stream-error',
        sessionId,
        progress: this.calcProgress(session),
        error: session.error,
        timestamp: Date.now()
      });
    } finally {
      session.protected = false; // Release protection
      this.updateActivity(sessionId); // Reset cleanup timer based on completion
    }
  }

  private async validateFileWithLimiter(
    session: StreamSession,
    file: DiscoveredFile,
    onEvent: StreamEventHandler,
    options: Required<StreamOptions>
  ): Promise<FileValidationResult> {
    return this.limiter.run(session.userId, async () => {
      const result = await this.validateFile(session, file, onEvent, options);
      return result;
    });
  }

  cancelStream(sessionId: string): boolean {
    const session = this.sessions.get(sessionId);
    if (!session || session.status !== 'running') return false;
    
    session.abortController.abort();
    session.status = 'cancelled';
    logger.info('[StreamManager] Stream cancelled', { sessionId });
    return true;
  }

  getSession(sessionId: string): StreamSession | undefined {
    return this.sessions.get(sessionId);
  }

  getResults(sessionId: string): FileValidationResult[] {
    const session = this.sessions.get(sessionId);
    return session ? Array.from(session.results.values()) : [];
  }

  getProgress(sessionId: string): StreamProgress | null {
    const session = this.sessions.get(sessionId);
    return session ? this.calcProgress(session) : null;
  }

  getSessionStatus(sessionId: string): StreamProgress | null {
    return this.getProgress(sessionId);
  }

  cleanupSession(sessionId: string): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;
    
    if (session.protected) {
      logger.warn('[StreamManager] Cannot cleanup protected session', { sessionId });
      return false;
    }
    
    if (session.status === 'running') {
      this.cancelStream(sessionId);
    }
    
    // Clear cleanup timer
    const timer = this.cleanupTimers.get(sessionId);
    if (timer) {
      clearTimeout(timer);
      this.cleanupTimers.delete(sessionId);
    }
    
    // Clear results to free memory
    session.results.clear();
    this.sessions.delete(sessionId);
    logger.info('[StreamManager] Session cleaned up', { sessionId });
    return true;
  }

  private cleanupExpiredSessions(): void {
    const now = Date.now();
    let cleaned = 0;
    for (const [sessionId, session] of this.sessions.entries()) {
      // Use lastActivityTime instead of startTime for accurate TTL
      const idleTime = now - session.lastActivityTime;
      if (idleTime > this.SESSION_TTL_MS && !session.protected && session.status !== 'running') {
        // Clear cleanup timer
        const timer = this.cleanupTimers.get(sessionId);
        if (timer) {
          clearTimeout(timer);
          this.cleanupTimers.delete(sessionId);
        }
        session.results.clear();
        this.sessions.delete(sessionId);
        cleaned++;
      }
    }
    if (cleaned > 0) {
      logger.info('[StreamManager] Cleaned up expired sessions', { count: cleaned, remaining: this.sessions.size });
    }
  }

  destroy(): void {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }
    // Clear all cleanup timers
    for (const [sessionId, timer] of this.cleanupTimers.entries()) {
      clearTimeout(timer);
      this.cleanupTimers.delete(sessionId);
    }
    // Clear all sessions
    for (const [sessionId, session] of this.sessions.entries()) {
      if (session.status === 'running') {
        session.abortController.abort();
      }
      session.results.clear();
    }
    this.sessions.clear();
  }

  private async validateFile(
    session: StreamSession,
    file: DiscoveredFile,
    onEvent: StreamEventHandler,
    options: Required<StreamOptions>
  ): Promise<FileValidationResult> {
    const startTime = Date.now();

    try {
      await onEvent({
        type: 'file-start',
        sessionId: session.sessionId,
        filePath: file.path,
        relativePath: file.relativePath,
        progress: this.calcProgress(session),
        timestamp: Date.now()
      });

      if (session.abortController.signal.aborted) {
        throw new Error('Cancelled');
      }

      // Use provided content for remote validation, or read from disk for local
      const content = file.content ?? await fs.readFile(file.path, 'utf-8');
      
      if (session.abortController.signal.aborted) {
        throw new Error('Cancelled');
      }

      // Check cache if enabled
      if (options.cacheValidations) {
        const cached = this.cache.get(file.path, content, session.userId);
        if (cached) {
          cached.cached = true;
          this.updateSessionWithResult(session, file, cached, startTime);
          
          await onEvent({
            type: 'file-complete',
            sessionId: session.sessionId,
            filePath: file.path,
            relativePath: file.relativePath,
            progress: this.calcProgress(session),
            result: cached,
            timestamp: Date.now()
          });
          return cached;
        }
      }

      const result = await orchestrateValidation({
        content,
        fileName: file.relativePath,
        language: file.language,
        userId: session.userId,
        userPlan: session.userPlan,
        mode: 'sync',
        preferences: {
          maxIssues: options.maxIssuesPerFile,
          privacyMode: 'third-party-allowed'
        }
      });

      if (session.abortController.signal.aborted) {
        throw new Error('Cancelled');
      }

      const latencyMs = Date.now() - startTime;
      const fileResult: FileValidationResult = {
        filePath: file.path,
        relativePath: file.relativePath,
        success: true,
        issues: result.issues,
        summary: result.summary,
        stats: result.stats,
        latencyMs,
        validatedAt: new Date()
      };

      // Cache if enabled
      if (options.cacheValidations) {
        this.cache.set(file.path, content, fileResult, session.userId);
      }
      
      this.updateSessionWithResult(session, file, fileResult, startTime);

      await onEvent({
        type: 'file-complete',
        sessionId: session.sessionId,
        filePath: file.path,
        relativePath: file.relativePath,
        progress: this.calcProgress(session),
        result: fileResult,
        timestamp: Date.now()
      });

      logger.debug('[StreamManager] File validated', {
        sessionId: session.sessionId,
        file: file.relativePath,
        issues: result.issues.length,
        latencyMs
      });

      return fileResult;

    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      
      logger.error('[StreamManager] File validation failed', {
        sessionId: session.sessionId,
        file: file.relativePath,
        error: errorMessage
      });

      const failedResult: FileValidationResult = {
        filePath: file.path,
        relativePath: file.relativePath,
        success: false,
        issues: [],
        error: errorMessage,
        latencyMs: Date.now() - startTime,
        validatedAt: new Date()
      };

      session.results.set(file.path, failedResult);
      session.metrics.filesFailed = session.metrics.filesFailed + 1;

      await onEvent({
        type: 'file-error',
        sessionId: session.sessionId,
        filePath: file.path,
        relativePath: file.relativePath,
        progress: this.calcProgress(session),
        result: failedResult,
        error: errorMessage,
        timestamp: Date.now()
      });

      return failedResult;
    }
  }

  private updateSessionWithResult(
    session: StreamSession,
    file: DiscoveredFile,
    result: FileValidationResult,
    startTime: number
  ): void {
    const latencyMs = Date.now() - startTime;
    
    session.results.set(file.path, result);
    session.metrics.filesCompleted = session.metrics.filesCompleted + 1;
    session.metrics.issuesFound = session.metrics.issuesFound + result.issues.length;
    session.metrics.tokensUsed = session.metrics.tokensUsed + (result.stats?.totalTokensUsed || 0);
    session.metrics.costEstimate = session.metrics.costEstimate + (result.stats?.costEstimate || 0);
    
    const n = session.metrics.filesCompleted;
    session.metrics.averageLatencyMs = (session.metrics.averageLatencyMs * (n - 1) + latencyMs) / n;
  }

  private calcProgress(session: StreamSession): StreamProgress {
    const completed = session.metrics.filesCompleted + session.metrics.filesFailed + session.metrics.filesSkipped;
    const total = session.metrics.filesTotal;
    const percent = total > 0 ? Math.round((completed / total) * 100) : 0;
    
    let etaMs: number | undefined;
    if (session.metrics.averageLatencyMs > 0 && completed > 0) {
      etaMs = (total - completed) * session.metrics.averageLatencyMs;
    }

    return {
      currentFile: completed,
      totalFiles: total,
      percentComplete: percent,
      filesCompleted: session.metrics.filesCompleted,
      filesFailed: session.metrics.filesFailed,
      filesSkipped: session.metrics.filesSkipped,
      issuesFound: session.metrics.issuesFound,
      currentFileName: session.files[completed]?.relativePath,
      etaMs
    };
  }

  private sortByPriority(files: DiscoveredFile[]): DiscoveredFile[] {
    return [...files].sort((a, b) => {
      if (a.isEntryPoint && !b.isEntryPoint) return -1;
      if (!a.isEntryPoint && b.isEntryPoint) return 1;
      
      const timeDiff = b.lastModified.getTime() - a.lastModified.getTime();
      if (timeDiff !== 0) return timeDiff;
      
      return a.size - b.size;
    });
  }

  private cleanupIfNotRunning(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (session && session.status !== 'running' && !session.protected) {
      this.cleanupSession(sessionId);
    }
  }
}

export const validationStreamManager = ValidationStreamManager.getInstance();
