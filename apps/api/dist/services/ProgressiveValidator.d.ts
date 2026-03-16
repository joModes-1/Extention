import { ValidatorInput, ValidatorContext } from '@ai-validator/validator-sdk';
import ChunkManager, { ValidationChunk, ChunkProgress } from './ChunkManager';
import ModelRotator from './ModelRotator';
export interface ProgressiveValidationOptions {
    functionsPerChunk?: number;
    maxConcurrentChunks?: number;
    onProgress?: (progress: ChunkProgress) => void;
    onChunkComplete?: (chunk: ValidationChunk, issues: any[]) => void;
    preferredModel?: string;
    retryFailed?: boolean;
    noTimeLimit?: boolean;
}
export interface ProgressiveValidationResult {
    issues: any[];
    metadata: {
        totalChunks: number;
        completedChunks: number;
        failedChunks: number;
        totalTime: number;
        modelsUsed: string[];
        statistics: any;
        chunked: boolean;
    };
}
export declare class ProgressiveValidator {
    private chunkManager;
    private modelRotator;
    private normalizationService;
    constructor();
    /**
     * Performs progressive chunked validation on a file
     * Breaks large files into 15-function chunks, validates each chunk progressively
     */
    validateProgressive(input: ValidatorInput, context: ValidatorContext, options?: ProgressiveValidationOptions): Promise<ProgressiveValidationResult>;
    /**
     * Determines if chunked validation should be used
     */
    private shouldUseChunking;
    /**
     * Processes all chunks with concurrent execution
     */
    private processAllChunks;
    /**
     * Checks if a chunk is complete
     */
    private isChunkComplete;
    /**
     * Processes a single chunk
     */
    private processChunk;
    /**
     * Calls the AI validator for a chunk using the actual AI validators
     */
    private callAIValidator;
    /**
     * Standard validation for small files (non-chunked)
     */
    private validateStandard;
    /**
     * Gets current validation progress
     */
    getProgress(): ChunkProgress;
    /**
     * Checks if validation is complete
     */
    isComplete(): boolean;
    /**
     * Subscribe to progress updates
     */
    onProgress(callback: (progress: ChunkProgress) => void): () => void;
    /**
     * Gets model rotator for external access
     */
    getModelRotator(): ModelRotator;
    /**
     * Gets chunk manager for external access
     */
    getChunkManager(): ChunkManager;
}
export default ProgressiveValidator;
//# sourceMappingURL=ProgressiveValidator.d.ts.map