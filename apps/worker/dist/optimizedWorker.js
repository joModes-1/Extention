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
exports.optimizedWorker = exports.OptimizedValidationWorker = exports.JobPriority = void 0;
require("dotenv/config");
const bullmq_1 = require("bullmq");
const ioredis_1 = __importDefault(require("ioredis"));
const logger_1 = require("@ai-validator/api/config/logger");
const config_1 = require("@ai-validator/api/config");
const types_1 = require("@ai-validator/shared/types");
var JobPriority;
(function (JobPriority) {
    JobPriority[JobPriority["CRITICAL"] = 1] = "CRITICAL";
    JobPriority[JobPriority["HIGH"] = 5] = "HIGH";
    JobPriority[JobPriority["NORMAL"] = 10] = "NORMAL";
    JobPriority[JobPriority["LOW"] = 20] = "LOW";
})(JobPriority || (exports.JobPriority = JobPriority = {}));
/**
 * Optimized Worker with Priority Queues and Metrics
 */
class OptimizedValidationWorker {
    workers;
    queues;
    queueEvents;
    connection;
    metrics;
    concurrencyLimits;
    userConcurrency;
    constructor() {
        const redisUrlToConnectionOptions = (redisUrl) => {
            const url = new URL(redisUrl);
            const dbFromPath = url.pathname?.startsWith('/') ? url.pathname.slice(1) : url.pathname;
            const db = dbFromPath ? parseInt(dbFromPath, 10) : undefined;
            const options = {
                host: url.hostname,
                port: url.port ? parseInt(url.port, 10) : 6379,
                username: url.username || undefined,
                password: url.password || undefined,
                db: Number.isFinite(db) ? db : undefined,
                maxRetriesPerRequest: null
            };
            if (url.protocol === 'rediss:') {
                options.tls = {};
            }
            return options;
        };
        // Use Redis URL if available, otherwise fall back to individual config
        this.connection = process.env.REDIS_URL
            ? new ioredis_1.default(redisUrlToConnectionOptions(process.env.REDIS_URL))
            : new ioredis_1.default({
                host: config_1.config.redis.host,
                port: config_1.config.redis.port,
                password: config_1.config.redis.password,
                db: config_1.config.redis.db,
                maxRetriesPerRequest: null
            });
        this.workers = new Map();
        this.queues = new Map();
        this.queueEvents = new Map();
        this.metrics = new Map();
        this.concurrencyLimits = new Map();
        this.userConcurrency = new Map();
        this.initializeQueues();
        this.initializeWorkers();
        this.setupMetricsCollection();
    }
    /**
     * Initialize priority queues
     */
    initializeQueues() {
        const queueNames = ['critical', 'normal', 'low'];
        for (const queueName of queueNames) {
            const queue = new bullmq_1.Queue(`validation-${queueName}`, {
                connection: this.connection.duplicate(),
                defaultJobOptions: {
                    removeOnComplete: {
                        age: 3600, // 1 hour
                        count: 100
                    },
                    removeOnFail: {
                        age: 86400, // 24 hours
                        count: 500
                    },
                    attempts: 3,
                    backoff: {
                        type: 'exponential',
                        delay: 2000
                    }
                }
            });
            const queueEvents = new bullmq_1.QueueEvents(`validation-${queueName}`, {
                connection: this.connection.duplicate()
            });
            this.queues.set(queueName, queue);
            this.queueEvents.set(queueName, queueEvents);
            // Initialize metrics
            this.metrics.set(queueName, {
                processed: 0,
                failed: 0,
                avgProcessingTime: 0,
                avgWaitingTime: 0,
                activeJobs: 0,
                waitingJobs: 0,
                completedJobs: 0,
                failedJobs: 0,
                latency: {
                    p50: 0,
                    p90: 0,
                    p95: 0,
                    p99: 0
                }
            });
        }
        // Set concurrency limits per queue
        this.concurrencyLimits.set('critical', 10);
        this.concurrencyLimits.set('normal', 5);
        this.concurrencyLimits.set('low', 2);
    }
    /**
     * Initialize workers for each priority queue
     */
    initializeWorkers() {
        for (const [queueName, concurrency] of this.concurrencyLimits) {
            const worker = new bullmq_1.Worker(`validation-${queueName}`, async (job) => this.processValidationJob(job, queueName), {
                connection: this.connection.duplicate(),
                concurrency,
                limiter: {
                    max: concurrency * 2,
                    duration: 1000
                },
                metrics: {
                    maxDataPoints: bullmq_1.MetricsTime.ONE_WEEK
                }
            });
            // Setup worker event handlers
            this.setupWorkerEvents(worker, queueName);
            this.workers.set(queueName, worker);
            logger_1.logger.info(`Worker initialized for queue '${queueName}' with concurrency ${concurrency}`);
        }
    }
    /**
     * Process validation job with rate limiting per user
     */
    async processValidationJob(job, queueName) {
        const startTime = Date.now();
        const { userId, userPlan } = job.data;
        try {
            // Check user concurrency limit
            if (!await this.checkUserConcurrency(userId, userPlan)) {
                // Requeue the job with delay
                await job.moveToDelayed(Date.now() + 5000, job.token);
                throw new Error('User concurrency limit exceeded');
            }
            // Increment user concurrency
            this.incrementUserConcurrency(userId);
            // Report progress
            await job.updateProgress(10);
            // Import orchestration dynamically to avoid circular dependencies
            const { orchestrateValidation } = await Promise.resolve().then(() => __importStar(require('@ai-validator/api/orchestrator')));
            // Run validation
            const jobData = job.data;
            const result = await orchestrateValidation({
                ...jobData,
                mode: 'async'
            });
            // Update metrics
            this.updateProcessingMetrics(queueName, Date.now() - startTime, true);
            return result;
        }
        catch (error) {
            logger_1.logger.error(`Job ${job.id} in queue ${queueName} failed:`, error);
            // Update metrics
            this.updateProcessingMetrics(queueName, Date.now() - startTime, false);
            // Check if we should retry
            if (job.attemptsMade < (job.opts.attempts || 3)) {
                throw error; // Will be retried
            }
            // Final failure - log and move to dead letter queue
            await this.moveToDeadLetterQueue(job, error);
            throw error;
        }
        finally {
            // Decrement user concurrency
            this.decrementUserConcurrency(userId);
        }
    }
    /**
     * Check if user can process another job
     */
    async checkUserConcurrency(userId, userPlan) {
        const current = this.userConcurrency.get(userId) || 0;
        // Set limits based on plan
        const limits = {
            [types_1.UserPlan.FREE]: 1,
            [types_1.UserPlan.PRO]: 3,
            [types_1.UserPlan.TEAM]: 5,
            [types_1.UserPlan.ENTERPRISE]: 10
        };
        const limit = limits[userPlan] || 1;
        return current < limit;
    }
    /**
     * Increment user concurrency counter
     */
    incrementUserConcurrency(userId) {
        const current = this.userConcurrency.get(userId) || 0;
        this.userConcurrency.set(userId, current + 1);
    }
    /**
     * Decrement user concurrency counter
     */
    decrementUserConcurrency(userId) {
        const current = this.userConcurrency.get(userId) || 0;
        this.userConcurrency.set(userId, Math.max(0, current - 1));
    }
    /**
     * Setup worker event handlers
     */
    setupWorkerEvents(worker, queueName) {
        worker.on('completed', (job, _returnValue) => {
            logger_1.logger.info(`Job ${job.id} in queue ${queueName} completed`);
            this.updateQueueMetrics(queueName, 'completed');
        });
        worker.on('failed', (job, error) => {
            logger_1.logger.error(`Job ${job?.id} in queue ${queueName} failed:`, error);
            this.updateQueueMetrics(queueName, 'failed');
        });
        worker.on('progress', (job, progress) => {
            logger_1.logger.debug(`Job ${job.id} progress: ${JSON.stringify(progress)}`);
        });
        worker.on('error', (error) => {
            logger_1.logger.error(`Worker error in queue ${queueName}:`, error);
        });
        worker.on('stalled', (jobId) => {
            logger_1.logger.warn(`Job ${jobId} stalled in queue ${queueName}`);
        });
    }
    /**
     * Setup metrics collection
     */
    setupMetricsCollection() {
        // Collect metrics every 30 seconds
        setInterval(() => {
            this.collectQueueMetrics();
        }, 30000);
    }
    /**
     * Collect queue metrics
     */
    async collectQueueMetrics() {
        for (const [queueName, queue] of this.queues) {
            try {
                const counts = await queue.getJobCounts();
                const metrics = this.metrics.get(queueName);
                metrics.activeJobs = counts.active;
                metrics.waitingJobs = counts.waiting;
                metrics.completedJobs = counts.completed;
                metrics.failedJobs = counts.failed;
                // Get worker metrics
                const worker = this.workers.get(queueName);
                if (worker && worker.getMetrics) {
                    const workerMetrics = await worker.getMetrics('completed');
                    if (workerMetrics.data.length > 0) {
                        // Calculate percentiles
                        const durations = workerMetrics.data.map((d) => d.duration);
                        durations.sort((a, b) => a - b);
                        metrics.latency.p50 = this.getPercentile(durations, 50);
                        metrics.latency.p90 = this.getPercentile(durations, 90);
                        metrics.latency.p95 = this.getPercentile(durations, 95);
                        metrics.latency.p99 = this.getPercentile(durations, 99);
                    }
                }
                logger_1.logger.debug(`Metrics for queue ${queueName}:`, metrics);
            }
            catch (error) {
                logger_1.logger.error(`Error collecting metrics for queue ${queueName}:`, error);
            }
        }
    }
    /**
     * Update processing metrics
     */
    updateProcessingMetrics(queueName, duration, success) {
        const metrics = this.metrics.get(queueName);
        if (!metrics) {
            return;
        }
        if (success) {
            metrics.processed++;
            // Update rolling average
            metrics.avgProcessingTime =
                (metrics.avgProcessingTime * (metrics.processed - 1) + duration) / metrics.processed;
        }
        else {
            metrics.failed++;
        }
    }
    /**
     * Update queue metrics
     */
    updateQueueMetrics(queueName, event) {
        const metrics = this.metrics.get(queueName);
        if (!metrics) {
            return;
        }
        if (event === 'completed') {
            metrics.completedJobs++;
        }
        else if (event === 'failed') {
            metrics.failedJobs++;
        }
    }
    /**
     * Get percentile from sorted array
     */
    getPercentile(sortedArray, percentile) {
        const index = Math.ceil((percentile / 100) * sortedArray.length) - 1;
        return sortedArray[Math.max(0, index)] || 0;
    }
    /**
     * Move job to dead letter queue
     */
    async moveToDeadLetterQueue(job, error) {
        const dlq = this.queues.get('dead-letter');
        if (!dlq) {
            // Create DLQ if it doesn't exist
            const deadLetterQueue = new bullmq_1.Queue('validation-dead-letter', {
                connection: this.connection.duplicate()
            });
            this.queues.set('dead-letter', deadLetterQueue);
        }
        await this.queues.get('dead-letter').add('failed-job', {
            originalJob: job.data,
            jobId: job.id,
            error: error.message,
            failedAt: new Date().toISOString(),
            attempts: job.attemptsMade
        });
    }
    /**
     * Add job to queue with priority routing
     */
    async addJob(data) {
        const priority = data.priority || JobPriority.NORMAL;
        let queueName = 'normal';
        if (priority <= JobPriority.CRITICAL) {
            queueName = 'critical';
        }
        else if (priority >= JobPriority.LOW) {
            queueName = 'low';
        }
        const queue = this.queues.get(queueName);
        const job = await queue.add('validation', data, {
            priority,
            delay: 0
        });
        logger_1.logger.info(`Job ${job.id} added to queue ${queueName} with priority ${priority}`);
        return job.id;
    }
    /**
     * Get metrics for all queues
     */
    getMetrics() {
        return new Map(this.metrics);
    }
    /**
     * Get metrics for specific queue
     */
    getQueueMetrics(queueName) {
        return this.metrics.get(queueName);
    }
    /**
     * Pause queue processing
     */
    async pauseQueue(queueName) {
        const worker = this.workers.get(queueName);
        if (worker) {
            await worker.pause();
            logger_1.logger.info(`Queue ${queueName} paused`);
        }
    }
    /**
     * Resume queue processing
     */
    async resumeQueue(queueName) {
        const worker = this.workers.get(queueName);
        if (worker) {
            await worker.resume();
            logger_1.logger.info(`Queue ${queueName} resumed`);
        }
    }
    /**
     * Graceful shutdown
     */
    async shutdown() {
        logger_1.logger.info('Shutting down optimized worker...');
        // Close all workers
        for (const [name, worker] of this.workers) {
            await worker.close();
            logger_1.logger.info(`Worker ${name} closed`);
        }
        // Close all queue events
        for (const events of this.queueEvents.values()) {
            await events.close();
        }
        // Close all queues
        for (const queue of this.queues.values()) {
            await queue.close();
        }
        // Close connection
        this.connection.disconnect();
        logger_1.logger.info('Optimized worker shutdown complete');
    }
}
exports.OptimizedValidationWorker = OptimizedValidationWorker;
// Export singleton instance
exports.optimizedWorker = new OptimizedValidationWorker();
// Graceful shutdown handlers
process.on('SIGTERM', async () => {
    await exports.optimizedWorker.shutdown();
    process.exit(0);
});
process.on('SIGINT', async () => {
    await exports.optimizedWorker.shutdown();
    process.exit(0);
});
//# sourceMappingURL=optimizedWorker.js.map