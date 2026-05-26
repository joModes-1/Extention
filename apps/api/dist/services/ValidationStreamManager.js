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
const CreditService_1 = require("./CreditService");
const DEFAULT_OPTIONS = {
    maxConcurrency: 3,
    batchSize: 5,
    enablePrioritization: true,
    cacheValidations: true,
    stopOnError: false,
    maxIssuesPerFile: 100
};
// ============================================================================
// Simple Concurrency Limiter (Per-User)
// ============================================================================
class ConcurrencyLimiter {
    running = new Map();
    queue = new Map();
    limit;
    MAX_QUEUE_DEPTH = 1000;
    QUEUE_TIMEOUT_MS = 30000; // 30 second timeout for queued requests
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
    // MAJOR FIX #15: Clear all pending requests for a user (e.g., on session end)
    clearUserQueue(userId) {
        const q = this.queue.get(userId);
        if (q) {
            // Reject all pending promises with timeout error
            for (const item of q) {
                if (item.timeoutId) {
                    clearTimeout(item.timeoutId);
                }
                item.reject(new Error('Request cancelled: session ended'));
            }
            this.queue.delete(userId);
        }
        this.running.delete(userId);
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
        // MAJOR FIX #14: Add timeout to queued promises to prevent memory leaks
        return new Promise((resolve, reject) => {
            const timeoutId = setTimeout(() => {
                // Remove this item from queue on timeout
                const userQueue = this.queue.get(userId);
                if (userQueue) {
                    const index = userQueue.findIndex(item => item.resolve === resolve);
                    if (index > -1) {
                        userQueue.splice(index, 1);
                        if (userQueue.length === 0) {
                            this.queue.delete(userId);
                        }
                    }
                }
                reject(new Error(`Queue timeout: request waited longer than ${this.QUEUE_TIMEOUT_MS}ms`));
            }, this.QUEUE_TIMEOUT_MS);
            const item = { resolve, reject, timeoutId };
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
    createSession(userId, workspaceRoot, files, userPlan = types_1.UserPlan.PRO, options = {}, isByok = false) {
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
            isByok,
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
                creditsUsed: 0,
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
            // cacheValidations=false means force a fresh AI call (skipCache=true)
            const result = await (0, orchestrator_1.orchestrateValidation)({
                content,
                fileName: file.relativePath,
                language: file.language,
                userId: session.userId,
                userPlan: session.userPlan,
                mode: 'sync',
                skipCache: !options.cacheValidations,
                preferences: {
                    maxIssues: options.maxIssuesPerFile,
                    privacyMode: 'third-party-allowed'
                }
            });
            // Per-file credit deduction. Workspace validation goes through this path
            // (not the worker), so without this every workspace scan would be free.
            // Cache hits report 0 tokens — deductActual no-ops on tokensUsed<=0.
            // Deduct BEFORE the cancel check so we still bill for work already done:
            // the AI has been called and the tokens have been consumed at the provider,
            // regardless of whether the user clicked cancel a moment later.
            const tokensUsed = result?.stats?.totalTokensUsed ?? 0;
            if (!session.isByok && tokensUsed > 0 && session.userId) {
                CreditService_1.CreditService.deductActual(session.userId, tokensUsed).catch((err) => logger_1.logger.error('[StreamManager] Credit deduction failed:', err));
            }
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
                cached: result.stats?.cacheHit ?? false,
                validatedAt: new Date()
            };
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
        session.metrics.creditsUsed = session.metrics.creditsUsed + (result.stats?.creditsUsed || 0);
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