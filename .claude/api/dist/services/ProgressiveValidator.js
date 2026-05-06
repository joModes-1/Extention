"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProgressiveValidator = void 0;
const logger_1 = require("../config/logger");
const reasoner_1 = require("../reasoner");
const ChunkManager_1 = __importDefault(require("./ChunkManager"));
const ModelRotator_1 = __importDefault(require("./ModelRotator"));
const manager_1 = require("../validators/manager");
class ProgressiveValidator {
    chunkManager;
    modelRotator;
    normalizationService;
    constructor() {
        this.chunkManager = new ChunkManager_1.default();
        this.modelRotator = new ModelRotator_1.default();
        this.normalizationService = new reasoner_1.NormalizationService();
    }
    /**
     * Performs progressive chunked validation on a file
     * Breaks large files into 15-function chunks, validates each chunk progressively
     */
    async validateProgressive(input, context, options = {}) {
        const startTime = Date.now();
        const { functionsPerChunk = 15, maxConcurrentChunks = 3, onProgress, onChunkComplete, preferredModel, retryFailed = true, noTimeLimit = true } = options;
        logger_1.logger.info('Starting progressive validation', {
            fileName: input.fileName,
            contentLength: input.content.length,
            functionsPerChunk,
            maxConcurrentChunks,
            noTimeLimit
        });
        // Build program graph
        const programGraph = await this.normalizationService.buildProgramGraphFromContent(input.content, input.fileName, input.language);
        const functionNodeCount = Array.isArray(programGraph?.nodes)
            ? programGraph.nodes.filter((n) => n?.kind === 'function').length
            : 0;
        // Build comprehensive slices for all functions
        const programGraphSlices = this.normalizationService.buildSemanticSlices(programGraph, functionNodeCount > 0 ? functionNodeCount : Number.MAX_SAFE_INTEGER);
        logger_1.logger.info(`Built ${programGraphSlices.length} slices from program graph`, {
            nodeCount: programGraph.nodes?.length || 0,
            edgeCount: programGraph.edges?.length || 0
        });
        // Check if chunking is needed
        const needsChunking = this.shouldUseChunking(programGraphSlices, input.content.length);
        if (!needsChunking) {
            // For small files, use standard validation
            logger_1.logger.info('File is small, using standard validation');
            return this.validateStandard(input, context, preferredModel);
        }
        // For large files, use chunked validation
        logger_1.logger.info('File is large, using chunked validation');
        // Create new chunk manager with specified config
        this.chunkManager = new ChunkManager_1.default(maxConcurrentChunks, functionsPerChunk);
        // Create chunks
        const chunks = this.chunkManager.createChunks(programGraphSlices);
        // Subscribe to progress updates
        if (onProgress) {
            this.chunkManager.onProgress(onProgress);
        }
        // Process all chunks
        await this.processAllChunks(chunks, input, context, onChunkComplete, preferredModel, retryFailed, noTimeLimit);
        // Aggregate results
        const aggregatedIssues = this.chunkManager.getAggregatedResults();
        const statistics = this.chunkManager.getStatistics();
        const totalTime = Date.now() - startTime;
        logger_1.logger.info('Progressive validation complete', {
            totalTime,
            totalChunks: chunks.length,
            totalIssues: aggregatedIssues.length,
            modelsUsed: statistics.modelsUsed
        });
        return {
            issues: aggregatedIssues,
            metadata: {
                totalChunks: chunks.length,
                completedChunks: statistics.completedChunks,
                failedChunks: statistics.failedChunks,
                totalTime,
                modelsUsed: statistics.modelsUsed,
                statistics,
                chunked: true
            }
        };
    }
    /**
     * Determines if chunked validation should be used
     */
    shouldUseChunking(slices, contentLength) {
        const THRESHOLDS = {
            maxSlices: 15,
            maxContentLength: 50 * 1024, // 50KB
            maxFunctions: 15
        };
        if (slices.length > THRESHOLDS.maxSlices)
            return true;
        if (contentLength > THRESHOLDS.maxContentLength)
            return true;
        const totalFunctions = slices.reduce((sum, slice) => {
            const fnCount = slice.context?.enclosingFunction ? 1 :
                (slice.graph?.nodes?.filter((n) => n.kind === 'function')?.length || 1);
            return sum + fnCount;
        }, 0);
        return totalFunctions > THRESHOLDS.maxFunctions;
    }
    /**
     * Processes all chunks with concurrent execution
     */
    async processAllChunks(chunks, input, context, onChunkComplete, preferredModel, retryFailed = true, noTimeLimit = true) {
        const processingPromises = [];
        const maxConcurrency = 3;
        // Start processing chunks concurrently
        while (true) {
            const chunk = this.chunkManager.getNextPendingChunk();
            if (!chunk)
                break;
            // Start processing chunk
            const processPromise = this.processChunk(chunk, input, context, onChunkComplete, preferredModel);
            processingPromises.push(processPromise);
            // Control concurrency
            if (processingPromises.length >= maxConcurrency) {
                await Promise.race(processingPromises);
                // Remove completed promises
                const index = processingPromises.findIndex(p => p === processPromise || this.isChunkComplete(chunk.chunkId));
                if (index > -1) {
                    processingPromises.splice(index, 1);
                }
            }
        }
        // Wait for all chunks to complete
        await Promise.all(processingPromises);
        // Retry failed chunks if enabled
        if (retryFailed) {
            const failedChunks = this.chunkManager.getFailedChunks();
            if (failedChunks.length > 0) {
                logger_1.logger.info(`Retrying ${failedChunks.length} failed chunks`);
                for (const failedChunk of failedChunks) {
                    this.chunkManager.retryChunk(failedChunk.chunkId);
                }
                // Process retry chunks
                await this.processAllChunks(failedChunks, input, context, onChunkComplete, preferredModel, false, // Don't retry again
                noTimeLimit);
            }
        }
    }
    /**
     * Checks if a chunk is complete
     */
    isChunkComplete(chunkId) {
        const progress = this.chunkManager.getProgress();
        // This is a helper method that would need proper implementation
        return false; // Placeholder
    }
    /**
     * Processes a single chunk
     */
    async processChunk(chunk, input, context, onChunkComplete, preferredModel) {
        try {
            // Get available model for this chunk
            const model = await this.modelRotator.getModelForChunk(chunk, preferredModel);
            if (!model) {
                throw new Error('No available AI models for validation');
            }
            logger_1.logger.info(`Processing chunk ${chunk.chunkId} with model ${model.id}`, {
                chunkIndex: chunk.index,
                totalChunks: chunk.totalChunks,
                sliceCount: chunk.slices.length
            });
            // Build enhanced context with only this chunk's slices
            const chunkContext = {
                ...context,
                programGraphSlices: chunk.slices,
                instruction: `CRITICAL: Only report MAJOR and CRITICAL issues. Do NOT report minor, info, or style issues - local validators (ESLint, TypeScript) already handle those.

Focus ONLY on:
- Memory leaks and resource exhaustion
- Security vulnerabilities (injection, XSS, CSRF, etc.)
- Race conditions and concurrency bugs
- Infinite loops and recursion without exit
- Unhandled promise rejections and async errors
- Prototype pollution and global state corruption
- Logic errors causing crashes or data loss

SEVERITY RULES:
- critical: Security vulnerabilities, guaranteed crashes, data corruption
- major: Memory leaks, race conditions, infinite loops, unhandled errors
- minor/info: NEVER report these - leave to local validators

Report each issue with line numbers, severity (critical or major only), and suggested fixes.`,
                chunkInfo: {
                    index: chunk.index,
                    total: chunk.totalChunks,
                    id: chunk.chunkId
                }
            };
            // Call AI validator with the model
            const result = await this.callAIValidator(input, chunkContext, model);
            // Record successful usage
            this.modelRotator.recordUsage(model.id, result.tokensUsed || 0, true);
            // Mark chunk complete
            this.chunkManager.completeChunk(chunk.chunkId, result, model.id);
            // Notify chunk completion
            if (onChunkComplete) {
                const issues = result.issues || [];
                onChunkComplete(chunk, issues);
            }
            logger_1.logger.info(`Chunk ${chunk.chunkId} completed successfully`, {
                issuesFound: result.issues?.length || 0,
                model: model.id,
                duration: Date.now() - (chunk.startedAt || Date.now())
            });
        }
        catch (error) {
            logger_1.logger.error(`Chunk ${chunk.chunkId} failed`, {
                error: error.message,
                chunkIndex: chunk.index
            });
            // Mark model as failed
            const model = await this.modelRotator.getModelForChunk(chunk);
            if (model) {
                this.modelRotator.markModelFailed(model.id, error.message);
            }
            // Mark chunk failed
            this.chunkManager.failChunk(chunk.chunkId, error.message);
        }
    }
    /**
     * Calls the AI validator for a chunk using the actual AI validators
     */
    async callAIValidator(input, context, model) {
        try {
            // Get all validators and filter for AI validators (those requiring network)
            const allValidators = manager_1.validatorManager.getValidators();
            logger_1.logger.info(`Total validators available: ${allValidators.length}`);
            const aiValidators = allValidators.filter(v => v.manifest?.capabilities?.requiresNetwork === true);
            logger_1.logger.info(`AI validators found: ${aiValidators.length}`, {
                aiValidatorNames: aiValidators.map(v => v.manifest?.name)
            });
            if (aiValidators.length === 0) {
                logger_1.logger.warn('No AI validators available');
                return { issues: [], tokensUsed: 0 };
            }
            // Select validator based on model provider
            let selectedValidator = aiValidators[0];
            // Try to match validator to model provider
            if (model.provider === 'groq') {
                selectedValidator = aiValidators.find(v => v.manifest?.name?.toLowerCase().includes('groq')) || aiValidators[0];
            }
            else if (model.provider === 'openrouter') {
                selectedValidator = aiValidators.find(v => v.manifest?.name?.toLowerCase().includes('openrouter') ||
                    v.manifest?.name?.toLowerCase().includes('gemini')) || aiValidators[0];
            }
            const enhancedContext = context;
            logger_1.logger.info(`Using AI validator: ${selectedValidator.manifest?.name} for chunk`, {
                model: model.id,
                provider: model.provider,
                hasSlices: !!enhancedContext.programGraphSlices,
                sliceCount: enhancedContext.programGraphSlices?.length || 0
            });
            // Call the validator with chunk context
            const result = await selectedValidator.validate(input, context);
            logger_1.logger.info(`AI validator completed`, {
                validatorName: selectedValidator.manifest?.name,
                issuesFound: result.issues?.length || 0,
                hasMetadata: !!result.metadata
            });
            return {
                issues: result.issues || [],
                tokensUsed: result.metadata?.tokensUsed || 0,
                metadata: {
                    model: model.id,
                    provider: model.provider,
                    validatorName: selectedValidator.manifest?.name,
                    executionTime: result.metadata?.executionTime
                }
            };
        }
        catch (error) {
            logger_1.logger.error('AI validator call failed:', error);
            throw error;
        }
    }
    /**
     * Standard validation for small files (non-chunked)
     */
    async validateStandard(input, context, preferredModel) {
        const startTime = Date.now();
        // Get best available model
        const model = preferredModel
            ? await this.modelRotator.getNextAvailableModel()
            : await this.modelRotator.getNextAvailableModel({ coding: true, reasoning: true });
        if (!model) {
            throw new Error('No available AI models for validation');
        }
        // Build context
        const programGraph = await this.normalizationService.buildProgramGraphFromContent(input.content, input.fileName, input.language);
        const slices = this.normalizationService.buildSemanticSlices(programGraph, 15);
        const enhancedContext = {
            ...context,
            programGraphSlices: slices
        };
        // Call AI validator
        const result = await this.callAIValidator(input, enhancedContext, model);
        this.modelRotator.recordUsage(model.id, result.tokensUsed || 0, true);
        const totalTime = Date.now() - startTime;
        return {
            issues: result.issues || [],
            metadata: {
                totalChunks: 1,
                completedChunks: 1,
                failedChunks: 0,
                totalTime,
                modelsUsed: [model.id],
                statistics: {
                    totalChunks: 1,
                    completedChunks: 1,
                    failedChunks: 0,
                    averageChunkTime: totalTime,
                    modelsUsed: [model.id]
                },
                chunked: false
            }
        };
    }
    /**
     * Gets current validation progress
     */
    getProgress() {
        return this.chunkManager.getProgress();
    }
    /**
     * Checks if validation is complete
     */
    isComplete() {
        return this.chunkManager.isComplete();
    }
    /**
     * Subscribe to progress updates
     */
    onProgress(callback) {
        return this.chunkManager.onProgress(callback);
    }
    /**
     * Gets model rotator for external access
     */
    getModelRotator() {
        return this.modelRotator;
    }
    /**
     * Gets chunk manager for external access
     */
    getChunkManager() {
        return this.chunkManager;
    }
}
exports.ProgressiveValidator = ProgressiveValidator;
exports.default = ProgressiveValidator;
//# sourceMappingURL=ProgressiveValidator.js.map