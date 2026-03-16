import 'dotenv/config';
import { ValidatorType, UserPlan } from '@ai-validator/shared/types';
export declare enum JobPriority {
    CRITICAL = 1,
    HIGH = 5,
    NORMAL = 10,
    LOW = 20
}
export interface ValidationJobData {
    content: string;
    fileName: string;
    fileType: string;
    language: string;
    userId: string;
    userPlan: UserPlan;
    preferences?: any;
    selectionRanges?: any;
    validatorType?: ValidatorType;
    priority?: JobPriority;
}
export interface QueueMetrics {
    processed: number;
    failed: number;
    avgProcessingTime: number;
    avgWaitingTime: number;
    activeJobs: number;
    waitingJobs: number;
    completedJobs: number;
    failedJobs: number;
    latency: {
        p50: number;
        p90: number;
        p95: number;
        p99: number;
    };
}
/**
 * Optimized Worker with Priority Queues and Metrics
 */
export declare class OptimizedValidationWorker {
    private workers;
    private queues;
    private queueEvents;
    private connection;
    private metrics;
    private concurrencyLimits;
    private userConcurrency;
    constructor();
    /**
     * Initialize priority queues
     */
    private initializeQueues;
    /**
     * Initialize workers for each priority queue
     */
    private initializeWorkers;
    /**
     * Process validation job with rate limiting per user
     */
    private processValidationJob;
    /**
     * Check if user can process another job
     */
    private checkUserConcurrency;
    /**
     * Increment user concurrency counter
     */
    private incrementUserConcurrency;
    /**
     * Decrement user concurrency counter
     */
    private decrementUserConcurrency;
    /**
     * Setup worker event handlers
     */
    private setupWorkerEvents;
    /**
     * Setup metrics collection
     */
    private setupMetricsCollection;
    /**
     * Collect queue metrics
     */
    private collectQueueMetrics;
    /**
     * Update processing metrics
     */
    private updateProcessingMetrics;
    /**
     * Update queue metrics
     */
    private updateQueueMetrics;
    /**
     * Get percentile from sorted array
     */
    private getPercentile;
    /**
     * Move job to dead letter queue
     */
    private moveToDeadLetterQueue;
    /**
     * Add job to queue with priority routing
     */
    addJob(data: ValidationJobData): Promise<string>;
    /**
     * Get metrics for all queues
     */
    getMetrics(): Map<string, QueueMetrics>;
    /**
     * Get metrics for specific queue
     */
    getQueueMetrics(queueName: string): QueueMetrics | undefined;
    /**
     * Pause queue processing
     */
    pauseQueue(queueName: string): Promise<void>;
    /**
     * Resume queue processing
     */
    resumeQueue(queueName: string): Promise<void>;
    /**
     * Graceful shutdown
     */
    shutdown(): Promise<void>;
}
export declare const optimizedWorker: OptimizedValidationWorker;
//# sourceMappingURL=optimizedWorker.d.ts.map