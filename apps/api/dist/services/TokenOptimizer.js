"use strict";
/**
 * Token Optimization Engine
 * Reduces AI usage cost by 30-70%
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.TokenOptimizer = void 0;
class TokenOptimizer {
    static DEFAULT_MAX_INPUT = 4000;
    static DEFAULT_MAX_OUTPUT = 800;
    static CHARS_PER_TOKEN = 4; // Approximation
    /**
     * Estimate token count from text
     * Improved algorithm: handles special characters better than naive length/4
     * - Emoji/unicode: count as 2-4 tokens each
     - Whitespace sequences: 1 token per boundary
     - Code identifiers: split on camelCase/snake_case
     */
    static estimateTokens(text) {
        if (!text)
            return 0;
        // Count emoji and special unicode characters (they consume more tokens)
        // Fix: Use single non-overlapping character class for all emoji ranges
        const emojiPattern = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/gu;
        const emojiCount = (text.match(emojiPattern) || []).length;
        // Split on word boundaries for better estimation
        // Fix: Simplified pattern - split on whitespace, camelCase boundaries, and common punctuation
        // Words, numbers, and identifiers are roughly 1 token each
        const words = text.split(/\s+|(?=[A-Z])|[_\-.,;()\[\]{}<>=!&|+*/%^]+/);
        const wordCount = words.filter(w => w.length > 0).length;
        // Long words get split into multiple tokens (approx 4 chars per token)
        let longWordExtra = 0;
        for (const word of words) {
            if (word.length > 4) {
                longWordExtra += Math.ceil(word.length / 4) - 1;
            }
        }
        // Base estimate: word count + extra for long words + emoji overhead
        return wordCount + longWordExtra + (emojiCount * 2);
    }
    /**
     * Optimize input for token reduction
     */
    static optimizeInput(code, options = {}) {
        // Fix: Enforce upper bounds to prevent abuse (max 16k input, 4k output)
        const MAX_INPUT_TOKENS_LIMIT = 16000;
        const MAX_OUTPUT_TOKENS_LIMIT = 4000;
        const maxInputTokens = Math.min(options.maxInputTokens || this.DEFAULT_MAX_INPUT, MAX_INPUT_TOKENS_LIMIT);
        let optimized = code;
        let originalTokens = this.estimateTokens(code);
        // Remove comments if explicitly enabled (default: false to preserve code)
        // Fix: Changed from `!== false` to `=== true` to match documented behavior
        if (options.removeComments === true) {
            // Remove single-line comments
            optimized = optimized.replace(/\/\/.*$/gm, '');
            // Remove multi-line comments
            optimized = optimized.replace(/\/\*[\s\S]*?\*\//g, '');
        }
        // Trim whitespace if enabled
        if (options.removeWhitespace) {
            optimized = optimized
                .replace(/\n\s*\n/g, '\n') // Remove empty lines
                .replace(/[ \t]+/g, ' '); // Collapse spaces
        }
        // Truncate if still too long
        // MAJOR FIX #24/#25/#26: Fix token truncation issues
        if (this.estimateTokens(optimized) > maxInputTokens) {
            // MAJOR FIX #25: Use codepoint-aware slicing to prevent breaking unicode
            // Convert to array of codepoints to handle multi-byte characters safely
            const codePoints = Array.from(optimized);
            // MAJOR FIX #24: Account for truncation notice tokens in the budget
            const TRUNCATION_NOTICE = '\n\n[Content truncated due to token limit]';
            const noticeTokens = this.estimateTokens(TRUNCATION_NOTICE);
            const effectiveMaxTokens = Math.max(1, maxInputTokens - noticeTokens);
            // Binary search for the right truncation point
            let low = 0, high = codePoints.length;
            let iterations = 0;
            const MAX_ITERATIONS = 50; // Safety limit
            while (low < high && iterations < MAX_ITERATIONS) {
                iterations++;
                const mid = Math.floor((low + high) / 2);
                // MAJOR FIX #25: Slice by codepoints, not byte indices
                const testText = codePoints.slice(0, mid).join('');
                if (this.estimateTokens(testText) <= effectiveMaxTokens) {
                    low = mid + 1;
                }
                else {
                    high = mid;
                }
            }
            // MAJOR FIX #24: Apply truncation with notice included in token count
            optimized = codePoints.slice(0, Math.max(0, low - 1)).join('');
            optimized += TRUNCATION_NOTICE;
            // MAJOR FIX #26: Validate the result doesn't exceed limit
            const finalTokens = this.estimateTokens(optimized);
            if (finalTokens > maxInputTokens) {
                // Emergency fallback: truncate more aggressively
                const emergencyCodePoints = Array.from(optimized);
                const ratio = maxInputTokens / finalTokens;
                const newLength = Math.floor(emergencyCodePoints.length * ratio * 0.9);
                optimized = emergencyCodePoints.slice(0, newLength).join('') + TRUNCATION_NOTICE;
            }
        }
        const optimizedTokens = this.estimateTokens(optimized);
        const savings = originalTokens - optimizedTokens;
        return {
            optimized,
            originalTokens,
            optimizedTokens,
            savings
        };
    }
    /**
     * Create optimized prompt for validation
     */
    static createValidationPrompt(code, language, options = {}) {
        const MAX_OUTPUT_TOKENS_LIMIT = 4000;
        const maxOutput = Math.min(options.maxOutputTokens || this.DEFAULT_MAX_OUTPUT, MAX_OUTPUT_TOKENS_LIMIT);
        // Optimize the input code
        const { optimized, optimizedTokens } = this.optimizeInput(code, options);
        // Build concise prompt
        const prompt = `Review this ${language} code for issues (be concise, max ${maxOutput} tokens):

\`\`\`${language}
${optimized}
\`\`\`

Identify:
1. Security vulnerabilities
2. Performance issues  
3. Code quality problems
4. Best practice violations

Format: JSON array of {severity, line, message, fix}`;
        // Estimate output (typically 1/4 of input for validation)
        const estimatedOutputTokens = Math.min(Math.ceil(optimizedTokens / 4), maxOutput);
        return {
            prompt,
            estimatedInputTokens: this.estimateTokens(prompt),
            estimatedOutputTokens
        };
    }
    /**
     * Truncate response if it exceeds token limit
     */
    static truncateResponse(response, maxTokens = 800) {
        const maxChars = maxTokens * this.CHARS_PER_TOKEN;
        if (response.length <= maxChars) {
            return response;
        }
        // Try to truncate at a complete JSON structure
        const truncated = response.substring(0, maxChars);
        // Fix: Only try JSON repair if response starts with [ or {
        const trimmed = truncated.trim();
        if (trimmed.startsWith('[')) {
            // Array: find matching closing bracket
            const lastValid = this.findLastValidArrayEnd(trimmed);
            if (lastValid > 0)
                return trimmed.substring(0, lastValid + 1);
        }
        else if (trimmed.startsWith('{')) {
            // Object: find matching closing brace
            const lastValid = this.findLastValidObjectEnd(trimmed);
            if (lastValid > 0)
                return trimmed.substring(0, lastValid + 1);
        }
        return truncated + '\n\n[Response truncated]';
    }
    /**
     * Get optimization stats
     */
    static getStats(original, optimized) {
        const originalTokens = this.estimateTokens(original);
        const optimizedTokens = this.estimateTokens(optimized);
        // Fix: Guard against division by zero
        const savingsPercent = originalTokens > 0
            ? ((originalTokens - optimizedTokens) / originalTokens) * 100
            : 0;
        return {
            originalTokens,
            optimizedTokens,
            savingsPercent: Math.round(savingsPercent * 100) / 100
        };
    }
    /**
     * Find the last valid position that closes an array structure
     */
    static findLastValidArrayEnd(str) {
        let depth = 0;
        let inString = false;
        let escapeNext = false;
        for (let i = 0; i < str.length; i++) {
            const char = str[i];
            if (escapeNext) {
                escapeNext = false;
                continue;
            }
            if (char === '\\' && inString) {
                escapeNext = true;
                continue;
            }
            if (char === '"' && (i === 0 || str[i - 1] !== '\\')) {
                inString = !inString;
                continue;
            }
            if (!inString) {
                if (char === '[')
                    depth++;
                if (char === ']') {
                    depth--;
                    if (depth === 0)
                        return i;
                }
            }
        }
        return -1;
    }
    /**
     * Find the last valid position that closes an object structure
     */
    static findLastValidObjectEnd(str) {
        let depth = 0;
        let inString = false;
        let escapeNext = false;
        for (let i = 0; i < str.length; i++) {
            const char = str[i];
            if (escapeNext) {
                escapeNext = false;
                continue;
            }
            if (char === '\\' && inString) {
                escapeNext = true;
                continue;
            }
            if (char === '"' && (i === 0 || str[i - 1] !== '\\')) {
                inString = !inString;
                continue;
            }
            if (!inString) {
                if (char === '{')
                    depth++;
                if (char === '}') {
                    depth--;
                    if (depth === 0)
                        return i;
                }
            }
        }
        return -1;
    }
}
exports.TokenOptimizer = TokenOptimizer;
//# sourceMappingURL=TokenOptimizer.js.map