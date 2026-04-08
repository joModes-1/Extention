"use strict";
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
    try {
        const maxRetriesPerRequest = Number(process.env.REDIS_MAX_RETRIES_PER_REQUEST) || 1;
        const connectTimeout = Number(process.env.REDIS_CONNECT_TIMEOUT_MS) || 2000;
        // Initialize validation queue
        exports.validationQueue = new bullmq_1.Queue('validation', {
            connection: {
                ...connection,
                maxRetriesPerRequest,
                connectTimeout
            },
            defaultJobOptions: {
                removeOnComplete: 100,
                removeOnFail: 1000,
                attempts: index_1.config.queue.retryAttempts,
                backoff: {
                    type: 'exponential',
                    delay: 2000
                }
            }
        });
        // Initialize queue events for monitoring
        exports.queueEvents = new bullmq_1.QueueEvents('validation', {
            connection: {
                ...connection,
                maxRetriesPerRequest,
                connectTimeout
            }
        });
        const onCompleted = ({ jobId, returnvalue }) => {
            logger_1.logger.info(`Job ${jobId} completed`);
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
        // Store cleanup callbacks
        cleanupCallbacks.push(() => {
            exports.queueEvents.off('completed', onCompleted);
            exports.queueEvents.off('failed', onFailed);
            exports.queueEvents.off('progress', onProgress);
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