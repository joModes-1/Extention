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
exports.validationStreamManager = exports.ValidationStreamManager = void 0;
const crypto = __importStar(require("crypto"));
const fs = __importStar(require("fs/promises"));
const path = __importStar(require("path"));
const types_1 = require("@ai-validator/shared/types");
const logger_1 = require("../config/logger");
const orchestrator_1 = require("../orchestrator");
const DEFAULT_OPTIONS = {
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
    cache = new Map();
    TTL_MS = 5 * 60 * 1000;
    MAX_SIZE = 2000;
    lastCleanup = Date.now();
    MAX_USER_ID_LENGTH = 256;
    get(filePath, content, userId) {
        const key = this.generateKey(filePath, content, userId);
        const entry = this.cache.get(key);
        if (!entry)
            return null;
        if (Date.now() > entry.expiry) {
            this.cache.delete(key);
            return null;
        }
        // Move to end (LRU) and return defensive copy
        this.cache.delete(key);
        this.cache.set(key, entry);
        return { ...entry.result };
    }
    set(filePath, content, result, userId) {
        // Enforce limits BEFORE inserting to avoid off-by-one
        this.enforceLimits();
        const key = this.generateKey(filePath, content, userId);
        this.cache.set(key, { result: { ...result }, expiry: Date.now() + this.TTL_MS });
    }
    enforceLimits() {
        const now = Date.now();
        // Periodic background cleanup every 60s
        if (now - this.lastCleanup > 60000) {
            for (const [k, v] of this.cache.entries()) {
                if (now > v.expiry)
                    this.cache.delete(k);
            }
            this.lastCleanup = now;
        }
        // Hard cap: LRU eviction
        while (this.cache.size > this.MAX_SIZE) {
            const firstKey = this.cache.keys().next().value;
            if (firstKey)
                this.cache.delete(firstKey);
        }
    }
    generateKey(filePath, content, userId) {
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
    running = new Map();
    queue = new Map();
    limit;
    MAX_QUEUE_DEPTH = 1000;
    constructor(limit) {
        this.limit = limit;
    }
    async run(userId, fn) {
        await this.acquire(userId);
        try {
            return await fn();
        }
        finally {
            this.release(userId);
        }
    }
    async acquire(userId) {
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
            }
            else {
                this.queue.set(userId, [item]);
            }
        });
    }
    release(userId) {
        const q = this.queue.get(userId);
        if (q && q.length > 0) {
            const next = q.shift();
            if (next) {
                next.resolve();
            }
            if (q.length === 0) {
                this.queue.delete(userId);
            }
        }
        else {
            const current = this.running.get(userId) || 0;
            const newCount = Math.max(0, current - 1);
            if (newCount === 0) {
                this.running.delete(userId);
            }
            else {
                this.running.set(userId, newCount);
            }
        }
    }
}
// ============================================================================
// Validation Stream Manager (Simplified)
// ============================================================================
class ValidationStreamManager {
    static instance;
    sessions = new Map();
    cache = new SimpleCache();
    limiter = new ConcurrencyLimiter(10);
    SESSION_TTL_MS = 60 * 60 * 1000; // 1 hour
    MAX_SESSIONS = 100;
    cleanupInterval = null;
    constructor() {
        // Start background cleanup
        this.cleanupInterval = setInterval(() => this.cleanupExpiredSessions(), 300000); // 5 min
        // Clear interval on process exit to prevent leaks in tests/hot-reload
        process.once('SIGINT', () => this.destroy());
        process.once('SIGTERM', () => this.destroy());
    }
    static getInstance() {
        if (!ValidationStreamManager.instance) {
            ValidationStreamManager.instance = new ValidationStreamManager();
        }
        return ValidationStreamManager.instance;
    }
    createSession(userId, workspaceRoot, files, userPlan = types_1.UserPlan.PRO, options = {}) {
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
        const session = {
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
        logger_1.logger.info('[StreamManager] Session created', { sessionId, userId, fileCount: files.length });
        return session;
    }
    cleanupTimers = new Map();
    scheduleCleanup(sessionId) {
        // Clear existing timer
        const existing = this.cleanupTimers.get(sessionId);
        if (existing)
            clearTimeout(existing);
        // Set new timer based on last activity
        const timer = setTimeout(() => this.cleanupIfNotRunning(sessionId), this.SESSION_TTL_MS);
        this.cleanupTimers.set(sessionId, timer);
    }
    updateActivity(sessionId) {
        const session = this.sessions.get(sessionId);
        if (session) {
            session.lastActivityTime = Date.now();
            this.scheduleCleanup(sessionId);
        }
    }
    async startStream(sessionId, onEvent, options = {}) {
        const session = this.sessions.get(sessionId);
        if (!session)
            throw new Error(`Session ${sessionId} not found`);
        if (session.status !== 'idle') {
            throw new Error(`Session ${sessionId} already ${session.status}`);
        }
        session.status = 'running';
        session.protected = true; // Prevent cleanup during processing
        this.updateActivity(sessionId); // Update activity and reset cleanup timer
        const opts = { ...DEFAULT_OPTIONS, ...options };
        logger_1.logger.info('[StreamManager] Starting validation', { sessionId, fileCount: session.files.length, batchSize: opts.batchSize });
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
                    logger_1.logger.info('[StreamManager] Stream aborted', { sessionId });
                    break;
                }
                // Update activity before each batch
                this.updateActivity(sessionId);
                // Process batch with concurrency limit
                const batchResults = await Promise.all(batch.map(file => this.validateFileWithLimiter(session, file, onEvent, opts)));
                // Check if any failed and stopOnError is enabled
                if (opts.stopOnError && batchResults.some(r => !r.success)) {
                    logger_1.logger.info('[StreamManager] Stopping on first error', { sessionId });
                    break;
                }
            }
            if (session.status === 'running') {
                session.status = 'completed';
                session.metrics.endTime = Date.now();
            }
            logger_1.logger.info('[StreamManager] Stream completed', {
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
        }
        catch (error) {
            session.status = 'error';
            session.error = error instanceof Error ? error.message : String(error);
            logger_1.logger.error('[StreamManager] Stream error', { sessionId, error: session.error });
            await onEvent({
                type: 'stream-error',
                sessionId,
                progress: this.calcProgress(session),
                error: session.error,
                timestamp: Date.now()
            });
        }
        finally {
            session.protected = false; // Release protection
            this.updateActivity(sessionId); // Reset cleanup timer based on completion
        }
    }
    async validateFileWithLimiter(session, file, onEvent, options) {
        return this.limiter.run(session.userId, async () => {
            const result = await this.validateFile(session, file, onEvent, options);
            return result;
        });
    }
    cancelStream(sessionId) {
        const session = this.sessions.get(sessionId);
        if (!session || session.status !== 'running')
            return false;
        session.abortController.abort();
        session.status = 'cancelled';
        logger_1.logger.info('[StreamManager] Stream cancelled', { sessionId });
        return true;
    }
    getSession(sessionId) {
        return this.sessions.get(sessionId);
    }
    getResults(sessionId) {
        const session = this.sessions.get(sessionId);
        return session ? Array.from(session.results.values()) : [];
    }
    getProgress(sessionId) {
        const session = this.sessions.get(sessionId);
        return session ? this.calcProgress(session) : null;
    }
    getSessionStatus(sessionId) {
        return this.getProgress(sessionId);
    }
    cleanupSession(sessionId) {
        const session = this.sessions.get(sessionId);
        if (!session)
            return false;
        if (session.protected) {
            logger_1.logger.warn('[StreamManager] Cannot cleanup protected session', { sessionId });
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
        logger_1.logger.info('[StreamManager] Session cleaned up', { sessionId });
        return true;
    }
    cleanupExpiredSessions() {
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
            logger_1.logger.info('[StreamManager] Cleaned up expired sessions', { count: cleaned, remaining: this.sessions.size });
        }
    }
    destroy() {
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
    async validateFile(session, file, onEvent, options) {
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
            const result = await (0, orchestrator_1.orchestrateValidation)({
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
            const fileResult = {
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
            logger_1.logger.debug('[StreamManager] File validated', {
                sessionId: session.sessionId,
                file: file.relativePath,
                issues: result.issues.length,
                latencyMs
            });
            return fileResult;
        }
        catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            logger_1.logger.error('[StreamManager] File validation failed', {
                sessionId: session.sessionId,
                file: file.relativePath,
                error: errorMessage
            });
            const failedResult = {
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
    updateSessionWithResult(session, file, result, startTime) {
        const latencyMs = Date.now() - startTime;
        session.results.set(file.path, result);
        session.metrics.filesCompleted = session.metrics.filesCompleted + 1;
        session.metrics.issuesFound = session.metrics.issuesFound + result.issues.length;
        session.metrics.tokensUsed = session.metrics.tokensUsed + (result.stats?.totalTokensUsed || 0);
        session.metrics.costEstimate = session.metrics.costEstimate + (result.stats?.costEstimate || 0);
        const n = session.metrics.filesCompleted;
        session.metrics.averageLatencyMs = (session.metrics.averageLatencyMs * (n - 1) + latencyMs) / n;
    }
    calcProgress(session) {
        const completed = session.metrics.filesCompleted + session.metrics.filesFailed + session.metrics.filesSkipped;
        const total = session.metrics.filesTotal;
        const percent = total > 0 ? Math.round((completed / total) * 100) : 0;
        let etaMs;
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
    sortByPriority(files) {
        return [...files].sort((a, b) => {
            if (a.isEntryPoint && !b.isEntryPoint)
                return -1;
            if (!a.isEntryPoint && b.isEntryPoint)
                return 1;
            const timeDiff = b.lastModified.getTime() - a.lastModified.getTime();
            if (timeDiff !== 0)
                return timeDiff;
            return a.size - b.size;
        });
    }
    cleanupIfNotRunning(sessionId) {
        const session = this.sessions.get(sessionId);
        if (session && session.status !== 'running' && !session.protected) {
            this.cleanupSession(sessionId);
        }
    }
}
exports.ValidationStreamManager = ValidationStreamManager;
exports.validationStreamManager = ValidationStreamManager.getInstance();
//# sourceMappingURL=ValidationStreamManager.js.map