import { Issue, ValidationSummary, ValidationStats, UserPlan } from '@ai-validator/shared/types';
import { DiscoveredFile } from './FileDiscoveryService';
export interface StreamSession {
    sessionId: string;
    userId: string;
    userPlan: UserPlan;
    isByok: boolean;
    workspaceRoot: string;
    files: DiscoveredFile[];
    status: 'idle' | 'running' | 'completed' | 'cancelled' | 'error';
    abortController: AbortController;
    startTime: number;
    lastActivityTime: number;
    protected: boolean;
    metrics: StreamMetrics;
    results: Map<string, FileValidationResult>;
    error?: string;
}
export interface StreamMetrics {
    filesTotal: number;
    filesCompleted: number;
    filesFailed: number;
    filesSkipped: number;
    issuesFound: number;
    tokensUsed: number;
    creditsUsed: number;
    averageLatencyMs: number;
    startTime: number;
    endTime?: number;
}
export interface FileValidationResult {
    filePath: string;
    relativePath: string;
    success: boolean;
    issues: Issue[];
    summary?: ValidationSummary;
    stats?: ValidationStats;
    error?: string;
    latencyMs: number;
    validatedAt: Date;
    cached?: boolean;
}
export interface StreamProgress {
    currentFile: number;
    totalFiles: number;
    percentComplete: number;
    filesCompleted: number;
    filesFailed: number;
    filesSkipped: number;
    issuesFound: number;
    currentFileName?: string;
    etaMs?: number;
}
export interface StreamEvent {
    type: 'connected' | 'file-start' | 'file-complete' | 'file-error' | 'stream-complete' | 'stream-error';
    sessionId: string;
    filePath?: string;
    relativePath?: string;
    progress: StreamProgress;
    result?: FileValidationResult;
    error?: string;
    timestamp: number;
}
export type StreamEventHandler = (event: StreamEvent) => void | Promise<void>;
export interface StreamOptions {
    maxConcurrency?: number;
    batchSize?: number;
    enablePrioritization?: boolean;
    cacheValidations?: boolean;
    stopOnError?: boolean;
    maxIssuesPerFile?: number;
}
export declare class ValidationStreamManager {
    private static instance;
    private sessions;
    private limiter;
    private readonly SESSION_TTL_MS;
    private readonly MAX_SESSIONS;
    private cleanupInterval;
    private constructor();
    static getInstance(): ValidationStreamManager;
    createSession(userId: string, workspaceRoot: string, files: DiscoveredFile[], userPlan?: UserPlan, options?: StreamOptions, isByok?: boolean): StreamSession;
    private cleanupTimers;
    private scheduleCleanup;
    private updateActivity;
    startStream(sessionId: string, onEvent: StreamEventHandler, options?: StreamOptions): Promise<void>;
    private validateFileWithLimiter;
    cancelStream(sessionId: string): boolean;
    getSession(sessionId: string): StreamSession | undefined;
    getResults(sessionId: string): FileValidationResult[];
    getProgress(sessionId: string): StreamProgress | null;
    getSessionStatus(sessionId: string): StreamProgress | null;
    cleanupSession(sessionId: string): boolean;
    private cleanupExpiredSessions;
    destroy(): void;
    private validateFile;
    private updateSessionWithResult;
    private calcProgress;
    private sortByPriority;
    private cleanupIfNotRunning;
}
export declare const validationStreamManager: ValidationStreamManager;
//# sourceMappingURL=ValidationStreamManager.d.ts.map