"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.queueService = void 0;
const bull_1 = __importDefault(require("bull"));
const CreditService_1 = require("./CreditService");
const ValidationCache_1 = require("./ValidationCache");
const TokenOptimizer_1 = require("./TokenOptimizer");
// Redis connection (use local Redis or cloud Redis)
const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';
class QueueService {
    validationQueue;
    static MAX_WORKERS = 5; // Control concurrency
    static MAX_ATTEMPTS = 3; // Retry attempts
    static BACKOFF_DELAY = 5000; // 5 seconds
    constructor() {
        this.validationQueue = new bull_1.default('ai-validation', redisUrl, {
            defaultJobOptions: {
                attempts: this.MAX_ATTEMPTS,
                backoff: {
                    type: 'exponential',
                    delay: this.BACKOFF_DELAY
                },
                removeOnComplete: 100,
                removeOnFail: 50
            },
            limiter: {
                max: 5, // Max 5 jobs per second
                duration: 1000 // Per second
            }
        });
        this.setupWorkers();
        this.setupEventHandlers();
    }
    /**
     * CRITICAL FIX #91: Strip sensitive fields before storing in Redis
     */
    computeJobData(data) {
        // Don't store raw API key in Redis - use hash or omit entirely
        const { apiKey, ...safeData } = data;
        return {
            ...safeData,
            // Store a hash for debugging/tracking if needed, but never the actual key
            apiKeyHash: apiKey ? require('crypto').createHash('sha256').update(apiKey).digest('hex').substring(0, 16) : undefined
        };
    }
    /**
     * Add a job to the queue
     */
    async addJob(data) {
        // CRITICAL FIX #91: Store job without API key in Redis
        const jobData = this.computeJobData(data);
        return await this.validationQueue.add(jobData, {
            jobId: data.requestId,
            priority: this.getJobPriority(data.userPlan)
        });
    }
    /**
     * Get job status
     */
    async getJobStatus(jobId) {
        const job = await this.validationQueue.getJob(jobId);
        if (!job)
            return null;
        return await job.getState();
    }
    /**
     * Get job result
     */
    async getJobResult(jobId) {
        const job = await this.validationQueue.getJob(jobId);
        if (!job)
            return null;
        const state = await job.getState();
        if (state === 'completed') {
            return job.returnvalue;
        }
        else if (state === 'failed') {
            return {
                success: false,
                error: job.failedReason || 'Job failed'
            };
        }
        return null;
    }
    /**
     * Setup queue workers
     */
    setupWorkers() {
        this.validationQueue.process(this.MAX_WORKERS, async (job) => {
            console.log(`[Queue] Processing job ${job.id} for user ${job.data.userId}`);
            try {
                return await this.processAIRequest(job.data);
            }
            catch (error) {
                console.error(`[Queue] Job ${job.id} failed:`, error);
                throw error;
            }
        });
    }
    /**
     * Process AI request (called by worker)
     * CRITICAL FIX #92: Use atomic reserveAndDeduct to prevent double-spend
     * CRITICAL FIX #94: Only cache AFTER successful credit deduction
     */
    async processAIRequest(data) {
        const { userId, userPlan, code, language, model, apiKey, estimatedTokens } = data;
        // 1. Check cache first — include userPlan so free and pro results don't cross-contaminate
        const cacheKey = ValidationCache_1.ValidationCache.generateKey(code, model, undefined, userPlan);
        const cached = await ValidationCache_1.ValidationCache.get(cacheKey);
        if (cached) {
            console.log(`[Queue] Cache hit for job ${data.requestId}`);
            return {
                success: true,
                result: cached,
                creditsUsed: 0,
                cached: true
            };
        }
        // 2. Call AI API first (we'll deduct credits atomically after)
        let result;
        try {
            result = await this.callAIAPI(code, language, model, apiKey, data.options);
        }
        catch (error) {
            return {
                success: false,
                error: error.message || 'AI API call failed'
            };
        }
        // BYOK: user supplied their own API key → billed directly by provider, skip credit deduction
        if (apiKey) {
            await ValidationCache_1.ValidationCache.set(ValidationCache_1.ValidationCache.generateKey(code, model, undefined, userPlan), result);
            return { success: true, result, creditsUsed: 0, cached: false };
        }
        const inputTokens = TokenOptimizer_1.TokenOptimizer.estimateTokens(code);
        const outputTokens = TokenOptimizer_1.TokenOptimizer.estimateTokens(JSON.stringify(result));
        const deduction = await CreditService_1.CreditService.reserveAndDeduct(userId, inputTokens, outputTokens);
        if (!deduction.success) {
            return {
                success: false,
                error: deduction.reason || 'Credit deduction failed'
            };
        }
        // CRITICAL FIX #94: Only cache AFTER successful credit deduction
        // Regenerate key (same params) to be explicit and avoid accidental key drift
        await ValidationCache_1.ValidationCache.set(ValidationCache_1.ValidationCache.generateKey(code, model, undefined, userPlan), result);
        return {
            success: true,
            result,
            creditsUsed: deduction.deducted,
            cached: false
        };
    }
    /**
     * Call AI API (placeholder - implement with actual DeepSeek API)
     */
    async callAIAPI(code, language, model, apiKey, options) {
        // TODO: Implement actual DeepSeek API call
        // This is a placeholder that simulates an AI response
        return new Promise((resolve) => {
            setTimeout(() => {
                resolve({
                    issues: [
                        {
                            severity: 'warning',
                            message: 'Consider adding error handling',
                            line: 1
                        }
                    ],
                    suggestions: ['Add try-catch blocks']
                });
            }, 1000); // Simulate 1s processing time
        });
    }
    /**
     * Setup event handlers for monitoring
     */
    setupEventHandlers() {
        this.validationQueue.on('completed', (job, result) => {
            console.log(`[Queue] Job ${job.id} completed. Credits used: ${result?.creditsUsed || 0}`);
        });
        this.validationQueue.on('failed', (job, err) => {
            console.error(`[Queue] Job ${job.id} failed:`, err.message);
        });
        this.validationQueue.on('stalled', (job) => {
            console.warn(`[Queue] Job ${job.id} stalled`);
        });
    }
    /**
     * Get queue statistics
     */
    async getQueueStats() {
        const [waiting, active, completed, failed] = await Promise.all([
            this.validationQueue.getWaitingCount(),
            this.validationQueue.getActiveCount(),
            this.validationQueue.getCompletedCount(),
            this.validationQueue.getFailedCount()
        ]);
        return { waiting, active, completed, failed };
    }
    /**
     * Determine job priority based on the user's plan. Priority 1 = highest.
     * Sourced from the central plan config so all four plans are honored.
     */
    getJobPriority(userPlan) {
        const { getPlanLimits } = require('../config/plans');
        return getPlanLimits(userPlan).queuePriority;
    }
    /**
     * Clean up old jobs
     * MAJOR FIX #97: Clean up stalled jobs and use aggressive removal to prevent API key persistence
     */
    async cleanup() {
        // Clean up completed, failed, AND stalled jobs
        await this.validationQueue.clean(24 * 3600 * 1000, 'completed');
        await this.validationQueue.clean(7 * 24 * 3600 * 1000, 'failed');
        await this.validationQueue.clean(24 * 3600 * 1000, 'stalled'); // MAJOR FIX #97: Clean stalled jobs
        // Also clean waiting jobs that are too old (possible orphans)
        const waitingJobs = await this.validationQueue.getWaiting(0, 1000);
        const oldJobs = waitingJobs.filter((job) => {
            const age = Date.now() - (job.timestamp || 0);
            return age > 7 * 24 * 3600 * 1000; // Older than 7 days
        });
        for (const job of oldJobs) {
            await job.remove();
        }
    }
    /**
     * MAJOR FIX #97: Immediately remove job data after completion to prevent API key persistence
     */
    async removeJobImmediately(jobId) {
        const job = await this.validationQueue.getJob(jobId);
        if (job) {
            await job.remove();
        }
    }
}
// Export singleton instance
exports.queueService = new QueueService();
//# sourceMappingURL=QueueService.js.map