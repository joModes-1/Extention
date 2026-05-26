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
exports.queueEvents = exports.validationWorker = exports.validationQueue = void 0;
exports.initializeQueue = initializeQueue;
exports.closeQueue = closeQueue;
exports.getQueueStatus = getQueueStatus;
const bullmq_1 = require("bullmq");
const index_1 = require("./index");
const logger_1 = require("./logger");
let isInitialized = false;
let cleanupCallbacks = [];
function redisUrlToConnectionOptions(redisUrl) {
    const url = new URL(redisUrl);
    const dbFromPath = url.pathname?.startsWith('/') ? url.pathname.slice(1) : url.pathname;
    const db = dbFromPath ? parseInt(dbFromPath, 10) : undefined;
    const connectionOptions = {
        host: url.hostname,
        port: url.port ? parseInt(url.port, 10) : 6379,
        username: url.username || undefined,
        password: url.password || undefined,
        db: Number.isFinite(db) ? db : undefined
    };
    if (url.protocol === 'rediss:') {
        connectionOptions.tls = {};
    }
    return connectionOptions;
}
const connection = process.env.REDIS_URL
    ? redisUrlToConnectionOptions(process.env.REDIS_URL)
    : {
        host: index_1.config.redis.host,
        port: index_1.config.redis.port,
        password: index_1.config.redis.password,
        db: index_1.config.redis.db
    };
async function initializeQueue() {
    if (isInitialized) {
        logger_1.logger.warn('Queue already initialized, skipping');
        return;
    }
    // When using Agenda/MongoDB queue, skip Redis entirely.
    // Jobs are enqueued and processed via agendaAdapter + agendaWorker processes.
    if (process.env.QUEUE_DRIVER === 'agenda') {
        logger_1.logger.info('[Queue] QUEUE_DRIVER=agenda — skipping Redis/BullMQ initialization');
        isInitialized = true;
        return;
    }
    try {
        const connectTimeout = Number(process.env.REDIS_CONNECT_TIMEOUT_MS) || 5000;
        // Retry forever with capped exponential backoff.
        // Returning null would permanently close the connection — never do that.
        const retryStrategy = (times) => Math.min(times * 1000, 30_000);
        const baseConnection = {
            ...connection,
            maxRetriesPerRequest: null, // required by BullMQ — don't reject pending cmds
            enableReadyCheck: false, // don't stall on LOADING; accept connection as soon as TCP is up
            connectTimeout,
            retryStrategy,
            family: 4, // force IPv4 — Redis Cloud does not listen on IPv6
            keepAlive: 10000 // Prevent Redis Cloud from dropping idle connections
        };
        // Initialize validation queue
        exports.validationQueue = new bullmq_1.Queue('validation', {
            connection: baseConnection,
            defaultJobOptions: {
                // Keep only a small number of finished jobs to avoid Redis growth
                removeOnComplete: { count: 10 },
                removeOnFail: { count: 10 },
                attempts: index_1.config.queue.retryAttempts,
                backoff: {
                    type: 'exponential',
                    delay: 2000
                }
            }
        });
        // Initialize queue events for monitoring
        exports.queueEvents = new bullmq_1.QueueEvents('validation', {
            connection: { ...baseConnection }
        });
        const onCompleted = ({ jobId }) => {
            // NOTE: Do NOT remove the job here.
            // waitUntilFinished() in the route handler subscribes to this same 'completed'
            // event and then calls validationQueue.getJob() to read returnvalue as a fallback.
            // Removing the job here creates a race where the job record is gone before the
            // route handler can retrieve it — causing false "queue busy" 503 errors.
            // Cleanup is handled automatically by removeOnComplete: { count: 10 }.
            logger_1.logger.info(`[Queue] Job ${jobId} completed successfully`);
        };
        const onFailed = ({ jobId, failedReason }) => {
            logger_1.logger.error(`Job ${jobId} failed: ${failedReason}`);
        };
        const onProgress = ({ jobId, data }) => {
            logger_1.logger.debug(`Job ${jobId} progress:`, data);
        };
        exports.queueEvents.on('completed', onCompleted);
        exports.queueEvents.on('failed', onFailed);
        exports.queueEvents.on('progress', onProgress);
        exports.queueEvents.on('error', (err) => logger_1.logger.error('[QueueEvents] Redis error:', err));
        exports.validationQueue.on('error', (err) => logger_1.logger.error('[Queue] Redis error:', err));
        // Store cleanup callbacks
        cleanupCallbacks.push(() => {
            exports.queueEvents.off('completed', onCompleted);
            exports.queueEvents.off('failed', onFailed);
            exports.queueEvents.off('progress', onProgress);
        });
        // Startup cleanup: remove old/waiting jobs that could be orphaned from prior runs
        try {
            const CLEANUP_AGE_MS = Number(process.env.QUEUE_CLEANUP_AGE_MS) || 7 * 24 * 3600 * 1000;
            // Fetch a bounded number of jobs to avoid blocking startup
            const completedJobs = await exports.validationQueue.getJobs(['completed'], 0, 1000);
            for (const job of completedJobs) {
                if (Date.now() - (job.timestamp || 0) > CLEANUP_AGE_MS) {
                    if (job.id)
                        await exports.validationQueue.remove(job.id);
                }
            }
            const waitingJobs = await exports.validationQueue.getJobs(['waiting', 'delayed'], 0, 1000);
            for (const job of waitingJobs) {
                if (Date.now() - (job.timestamp || 0) > CLEANUP_AGE_MS) {
                    if (job.id)
                        await exports.validationQueue.remove(job.id);
                }
            }
            logger_1.logger.info('[Queue] Startup cleanup completed');
        }
        catch (err) {
            logger_1.logger.error('[Queue] Startup cleanup failed:', err);
        }
        // Initialize worker to process validation jobs
        // No execution timeout — let AI validators (Claude, etc.) run to completion
        // regardless of how long they take. The worker slot stays occupied until done.
        exports.validationWorker = new bullmq_1.Worker('validation', async (job) => {
            const data = job.data;
            logger_1.logger.info(`[Worker] Processing job ${job.id}`, { userId: data.userId });
            await job.updateProgress(10);
            // Lazy import avoids circular dependency issues at module load time
            const { orchestrateValidation } = await Promise.resolve().then(() => __importStar(require('../orchestrator')));
            const result = await orchestrateValidation({
                content: data.content,
                fileName: data.fileName,
                language: data.language,
                preferences: data.preferences,
                mode: 'sync',
                validatorType: data.validatorType,
                userId: data.userId ?? 'anonymous',
                userPlan: data.userPlan
            });
            await job.updateProgress(100);
            return result;
        }, {
            connection: { ...baseConnection },
            concurrency: index_1.config.queue.concurrency || 5
        });
        exports.validationWorker.on('error', (err) => logger_1.logger.error('[Worker] Redis error:', err));
        exports.validationWorker.on('completed', (job) => {
            logger_1.logger.info(`[Worker] Job ${job.id} completed`);
        });
        exports.validationWorker.on('failed', async (job, err) => {
            logger_1.logger.error(`[Worker] Job ${job?.id} failed: ${err.message}`);
            if (!job)
                return;
            const maxAttempts = job.opts?.attempts ?? index_1.config.queue.retryAttempts ?? 3;
            const allRetriesExhausted = job.attemptsMade >= maxAttempts;
            // Only refund after all retries are exhausted — not on intermediate failures
            // that will be retried, to avoid giving the user free retries.
            if (allRetriesExhausted) {
                const { creditsDeducted, userId } = job.data;
                if (creditsDeducted && creditsDeducted > 0 && userId) {
                    try {
                        const { CreditService } = await Promise.resolve().then(() => __importStar(require('../services/CreditService')));
                        await CreditService.addCredits(userId, creditsDeducted);
                        logger_1.logger.info(`[Worker] Refunded ${creditsDeducted} credits to ${userId} after exhausting retries`);
                    }
                    catch (refundErr) {
                        logger_1.logger.error(`[Worker] Failed to refund credits to ${userId}:`, refundErr);
                    }
                }
            }
        });
        logger_1.logger.info('Queue system initialized');
        isInitialized = true;
    }
    catch (error) {
        logger_1.logger.error('Failed to initialize queue:', error);
        throw error;
    }
}
async function closeQueue() {
    // Clean up event listeners
    cleanupCallbacks.forEach(cb => cb());
    cleanupCallbacks = [];
    if (exports.validationWorker) {
        await exports.validationWorker.close();
    }
    if (exports.validationQueue) {
        await exports.validationQueue.close();
    }
    if (exports.queueEvents) {
        await exports.queueEvents.close();
    }
    isInitialized = false;
    logger_1.logger.info('Queue system closed');
}
async function getQueueStatus() {
    if (!exports.validationQueue || !isInitialized) {
        throw new Error('Queue not initialized');
    }
    const [waiting, active, completed, failed] = await Promise.all([
        exports.validationQueue.getWaitingCount(),
        exports.validationQueue.getActiveCount(),
        exports.validationQueue.getCompletedCount(),
        exports.validationQueue.getFailedCount()
    ]);
    return {
        waiting,
        active,
        completed,
        failed
    };
}
//# sourceMappingURL=queue.js.map