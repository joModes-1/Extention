import Bull from 'bull';
export interface AIJobData {
    userId: string;
    userPlan?: 'free' | 'pro' | 'team' | 'enterprise';
    requestId: string;
    code: string;
    language: string;
    model: string;
    apiKey: string;
    estimatedTokens: {
        input: number;
        output: number;
    };
    options?: {
        streaming?: boolean;
        maxTokens?: number;
    };
}
export interface AIJobResult {
    success: boolean;
    result?: any;
    error?: string;
    creditsUsed?: number;
    cached?: boolean;
}
declare class QueueService {
    private validationQueue;
    private static readonly MAX_WORKERS;
    private static readonly MAX_ATTEMPTS;
    private static readonly BACKOFF_DELAY;
    constructor();
    /**
     * CRITICAL FIX #91: Strip sensitive fields before storing in Redis
     */
    private computeJobData;
    /**
     * Add a job to the queue
     */
    addJob(data: AIJobData): Promise<Bull.Job<AIJobData>>;
    /**
     * Get job status
     */
    getJobStatus(jobId: string): Promise<Bull.JobStatus | null>;
    /**
     * Get job result
     */
    getJobResult(jobId: string): Promise<AIJobResult | null>;
    /**
     * Setup queue workers
     */
    private setupWorkers;
    /**
     * Process AI request (called by worker)
     * CRITICAL FIX #92: Use atomic reserveAndDeduct to prevent double-spend
     * CRITICAL FIX #94: Only cache AFTER successful credit deduction
     */
    private processAIRequest;
    /**
     * Call AI API (placeholder - implement with actual DeepSeek API)
     */
    private callAIAPI;
    /**
     * Setup event handlers for monitoring
     */
    private setupEventHandlers;
    /**
     * Get queue statistics
     */
    getQueueStats(): Promise<{
        waiting: number;
        active: number;
        completed: number;
        failed: number;
    }>;
    /**
     * Determine job priority based on the user's plan. Priority 1 = highest.
     * Sourced from the central plan config so all four plans are honored.
     */
    private getJobPriority;
    /**
     * Clean up old jobs
     * MAJOR FIX #97: Clean up stalled jobs and use aggressive removal to prevent API key persistence
     */
    cleanup(): Promise<void>;
    /**
     * MAJOR FIX #97: Immediately remove job data after completion to prevent API key persistence
     */
    removeJobImmediately(jobId: string): Promise<void>;
}
export declare const queueService: QueueService;
export {};
//# sourceMappingURL=QueueService.d.ts.map