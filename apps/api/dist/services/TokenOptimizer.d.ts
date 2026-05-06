/**
 * Token Optimization Engine
 * Reduces AI usage cost by 30-70%
 */
export interface OptimizationOptions {
    maxInputTokens?: number;
    maxOutputTokens?: number;
    trimContext?: boolean;
    removeComments?: boolean;
    removeWhitespace?: boolean;
}
export declare class TokenOptimizer {
    private static readonly DEFAULT_MAX_INPUT;
    private static readonly DEFAULT_MAX_OUTPUT;
    private static readonly CHARS_PER_TOKEN;
    /**
     * Estimate token count from text
     * Improved algorithm: handles special characters better than naive length/4
     * - Emoji/unicode: count as 2-4 tokens each
     - Whitespace sequences: 1 token per boundary
     - Code identifiers: split on camelCase/snake_case
     */
    static estimateTokens(text: string): number;
    /**
     * Optimize input for token reduction
     */
    static optimizeInput(code: string, options?: OptimizationOptions): {
        optimized: string;
        originalTokens: number;
        optimizedTokens: number;
        savings: number;
    };
    /**
     * Create optimized prompt for validation
     */
    static createValidationPrompt(code: string, language: string, options?: OptimizationOptions): {
        prompt: string;
        estimatedInputTokens: number;
        estimatedOutputTokens: number;
    };
    /**
     * Truncate response if it exceeds token limit
     */
    static truncateResponse(response: string, maxTokens?: number): string;
    /**
     * Get optimization stats
     */
    static getStats(original: string, optimized: string): {
        originalTokens: number;
        optimizedTokens: number;
        savingsPercent: number;
    };
    /**
     * Find the last valid position that closes an array structure
     */
    private static findLastValidArrayEnd;
    /**
     * Find the last valid position that closes an object structure
     */
    private static findLastValidObjectEnd;
}
//# sourceMappingURL=TokenOptimizer.d.ts.map