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
export declare class AgendaQueueService {
    private agenda;
    private readonly mongoUri;
    constructor();
    /** Strip apiKey before persisting, record the boolean flag for credit logic. */
    private computeJobData;
    addJob(data: AIJobData): Promise<any>;
    /**
     * Check whether a user is allowed to enqueue another job.
     * Call this at the API level before addJob() to prevent queue flooding.
     */
    canEnqueue(userId: string, isByok: boolean, userPlan?: string): Promise<boolean>;
    getJobStatus(jobId: string): Promise<string | null>;
    getJobResult(jobId: string): Promise<any | null>;
    getJobByRequestId(jobId: string): Promise<any | null>;
    removeJobImmediately(jobId: string): Promise<void>;
    getQueueStats(): Promise<{
        waiting: number;
        active: number;
        completed: number;
        failed: number;
    }>;
    cleanup(): Promise<void>;
}
export declare const agendaQueueService: AgendaQueueService;
//# sourceMappingURL=agendaAdapter.d.ts.map