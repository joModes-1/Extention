export interface AIJobData {
    userId: string;
    userPlan?: 'free' | 'pro' | 'team' | 'enterprise';
    requestId: string;
    content?: string;
    fileName?: string;
    fileType?: string;
    language?: string;
    model?: string;
    apiKey?: string;
    isByok?: boolean;
    estimatedTokens?: {
        input: number;
        output: number;
    };
    options?: Record<string, any>;
    result?: any;
}
export interface AIJobResult {
    success: boolean;
    result?: any;
    error?: string;
    creditsUsed?: number;
    cached?: boolean;
}
export declare class QueueService {
    private agenda;
    private readonly mongoUri;
    constructor();
    /**
     * Strip apiKey before persisting, record the boolean flag for credit logic.
     * Routes determine isByok upstream (checkCreditsMiddleware) and don't pass apiKey
     * here — preserve the route's decision instead of forcing it to false.
     */
    private computeJobData;
    /**
     * Add a job to the queue
     */
    addJob(data: AIJobData): Promise<any>;
    /**
     * Check whether a user is allowed to enqueue another job.
     */
    canEnqueue(userId: string, isByok: boolean, userPlan?: string): Promise<boolean>;
    /**
     * Get job status
     */
    getJobStatus(jobId: string): Promise<string | null>;
    /**
     * Get job result
     */
    getJobResult(jobId: string): Promise<AIJobResult | null>;
    /**
     * Get job by request ID
     */
    getJobByRequestId(jobId: string): Promise<any | null>;
    /**
     * Remove job data
     */
    removeJobImmediately(jobId: string): Promise<void>;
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
     * Clean up old jobs
     */
    cleanup(): Promise<void>;
}
export declare const queueService: QueueService;
//# sourceMappingURL=QueueService.d.ts.map