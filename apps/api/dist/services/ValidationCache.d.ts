export declare class ValidationCache {
    private static readonly DEFAULT_TTL;
    private static readonly MAX_CACHE_SIZE;
    private static readonly CLEANUP_INTERVAL_MS;
    private static readonly CACHE_VERSION;
    /**
     * Generate cache key from content, model, preferences, and userPlan.
     * Including userPlan prevents a free-tier cached result being served to a pro
     * user (or vice versa) when the validators produce plan-specific output.
     */
    static generateKey(content: string, model: string, preferences?: any, userPlan?: string): string;
    /**
     * Get cached value
     */
    static get(key: string): Promise<any | null>;
    /**
     * Periodic cleanup of expired entries to prevent memory leak
     * Fix #38: Expired entries only cleaned up on access - add periodic cleanup
     */
    private static _cleanupExpiredIfNeeded;
    /**
     * Set cache value
     */
    static set(key: string, value: any, ttl?: number): Promise<void>;
    /**
     * Delete cache entry
     */
    static delete(key: string): Promise<void>;
    /**
     * Clear all cache
     */
    static clear(): Promise<void>;
    /**
     * Get cache stats
     */
    static getStats(): {
        size: number;
    };
}
//# sourceMappingURL=ValidationCache.d.ts.map