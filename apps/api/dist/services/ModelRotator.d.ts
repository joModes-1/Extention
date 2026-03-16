export interface AIModel {
    id: string;
    name: string;
    provider: 'groq' | 'openrouter' | 'together' | 'replicate' | 'huggingface' | 'other';
    contextLength: number;
    priority: number;
    rateLimits: {
        requestsPerMinute: number;
        tokensPerMinute: number;
        tokensPerDay: number;
    };
    capabilities: {
        coding: boolean;
        reasoning: boolean;
        largeContext: boolean;
    };
    apiKey?: string;
    apiEndpoint?: string;
}
export interface ModelUsage {
    modelId: string;
    lastUsed: number;
    requestCount: number;
    tokenCount: number;
    isAvailable: boolean;
    nextAvailableTime: number;
    consecutiveFailures: number;
}
export declare class ModelRotator {
    private models;
    private usage;
    private currentIndex;
    private rotationEnabled;
    private fallbackEnabled;
    constructor();
    /**
     * Initialize all 14+ free models from Groq and OpenRouter
     */
    private initializeDefaultModels;
    /**
     * Gets the next available model using smart rotation
     */
    getNextAvailableModel(requirements?: {
        coding?: boolean;
        reasoning?: boolean;
        largeContext?: boolean;
    }): Promise<AIModel | null>;
    /**
     * Checks if a model is currently available based on rate limits
     */
    private isModelAvailable;
    /**
     * Records usage of a model
     */
    recordUsage(modelId: string, tokensUsed?: number, success?: boolean): void;
    /**
     * Marks a model as failed and temporarily disables it
     */
    markModelFailed(modelId: string, error?: string): void;
    /**
     * Resets a model's availability
     */
    resetModel(modelId: string): void;
    /**
     * Gets all models
     */
    getAllModels(): AIModel[];
    /**
     * Gets available models
     */
    getAvailableModels(): AIModel[];
    /**
     * Gets usage statistics for all models
     */
    getStatistics(): {
        modelId: string;
        requestCount: number;
        tokenCount: number;
        isAvailable: boolean;
        consecutiveFailures: number;
    }[];
    /**
     * Adds a custom model
     */
    addModel(model: AIModel): void;
    /**
     * Enables or disables model rotation
     */
    setRotationEnabled(enabled: boolean): void;
    /**
     * Enables or disables fallback waiting
     */
    setFallbackEnabled(enabled: boolean): void;
    /**
     * Gets the best model for a specific chunk based on size and complexity
     */
    getModelForChunk(chunk: any, preferredModel?: string): Promise<AIModel | null>;
    private delay;
}
export default ModelRotator;
//# sourceMappingURL=ModelRotator.d.ts.map