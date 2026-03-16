export interface ValidationChunk {
    chunkId: string;
    sliceIds: string[];
    slices: any[];
    index: number;
    totalChunks: number;
    status: 'pending' | 'processing' | 'completed' | 'failed';
    result?: any;
    error?: string;
    startedAt?: number;
    completedAt?: number;
    modelUsed?: string;
}
export interface ChunkProgress {
    totalChunks: number;
    completedChunks: number;
    pendingChunks: number;
    processingChunks: number;
    failedChunks: number;
    totalSlices: number;
    processedSlices: number;
    percentComplete: number;
    estimatedTimeRemaining?: number;
    currentChunk?: ValidationChunk;
}
export declare class ChunkManager {
    private chunks;
    private activeChunks;
    private maxConcurrentChunks;
    private functionsPerChunk;
    private progressCallbacks;
    private completeCallbacks;
    private isProcessing;
    private startTime;
    constructor(maxConcurrentChunks?: number, functionsPerChunk?: number);
    /**
     * Breaks slices into chunks based on function count
     */
    createChunks(slices: any[]): ValidationChunk[];
    /**
     * Groups slices by their enclosing function to keep related slices together
     */
    private groupSlicesByFunction;
    /**
     * Counts functions in a slice (usually 1 per function-based slice)
     */
    private countFunctionsInSlice;
    /**
     * Gets next pending chunk for processing
     */
    getNextPendingChunk(): ValidationChunk | null;
    /**
     * Marks a chunk as completed with results
     */
    completeChunk(chunkId: string, result: any, modelUsed: string): void;
    /**
     * Marks a chunk as failed
     */
    failChunk(chunkId: string, error: string): void;
    /**
     * Gets current progress status
     */
    getProgress(): ChunkProgress;
    /**
     * Subscribe to progress updates
     */
    onProgress(callback: (progress: ChunkProgress) => void): () => void;
    /**
     * Subscribe to completion
     */
    onComplete(callback: (chunks: ValidationChunk[]) => void): () => void;
    /**
     * Notify all progress listeners
     */
    private notifyProgress;
    /**
     * Notify completion listeners
     */
    private notifyComplete;
    /**
     * Gets aggregated results from all completed chunks
     */
    getAggregatedResults(): any[];
    /**
     * Checks if all chunks are processed
     */
    isComplete(): boolean;
    /**
     * Gets failed chunks for retry
     */
    getFailedChunks(): ValidationChunk[];
    /**
     * Resets a failed chunk to pending for retry
     */
    retryChunk(chunkId: string): void;
    /**
     * Gets statistics about chunk processing
     */
    getStatistics(): {
        totalChunks: number;
        completedChunks: number;
        failedChunks: number;
        averageChunkTime: number;
        modelsUsed: string[];
    };
}
export default ChunkManager;
//# sourceMappingURL=ChunkManager.d.ts.map