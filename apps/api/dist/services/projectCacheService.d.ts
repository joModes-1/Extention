import Redis from 'ioredis';
export interface ProjectCacheConfig {
    enabled: boolean;
    ttl: number;
    maxCacheSize: number;
    compressionEnabled: boolean;
    versionTracking: boolean;
}
export interface CacheEntry {
    key: string;
    projectId: string;
    contentHash: string;
    validationResults: any;
    metadata: {
        validatorVersion: string;
        rulesVersion: string;
        timestamp: number;
        size: number;
        hits: number;
        compressed?: boolean;
    };
}
export interface CacheStats {
    totalEntries: number;
    totalSize: number;
    hitRate: number;
    missRate: number;
    averageLatency: number;
    projectStats: Map<string, ProjectStats>;
}
export interface ProjectStats {
    projectId: string;
    entries: number;
    size: number;
    hits: number;
    misses: number;
    lastAccess: Date;
}
/**
 * Project-Level Caching Service
 * Manages Redis-based caching for validation results per project
 */
export declare class ProjectCacheService {
    private redis;
    private config;
    private stats;
    private cleanupTimer;
    private statsCleanupTimer;
    private globalStats;
    private readonly MAX_TRACKED_PROJECTS;
    constructor(redis: Redis, config?: Partial<ProjectCacheConfig>);
    /**
     * Stop the service and cleanup resources
     */
    stop(): void;
    /**
     * Initialize periodic cleanup job
     */
    private initializeCleanupJob;
    private initializeStatsCleanupJob;
    /**
     * Generate cache key for content
     */
    private generateCacheKey;
    /**
     * Generate content hash
     */
    private generateContentHash;
    /**
     * Get cached validation results
     */
    get(projectId: string, content: string, validatorType: string, options?: {
        validatorVersion?: string;
        rulesVersion?: string;
    }): Promise<any | null>;
    /**
     * Set cached validation results
     */
    set(projectId: string, content: string, validatorType: string, validationResults: any, options?: {
        validatorVersion?: string;
        rulesVersion?: string;
        ttl?: number;
    }): Promise<void>;
    /**
     * Clear cache for a specific project
     */
    clearProjectCache(projectId: string): Promise<number>;
    /**
     * Clear all cache
     */
    clearAllCache(): Promise<number>;
    /**
     * Get cache statistics
     */
    getCacheStats(): CacheStats;
    /**
     * Update statistics
     */
    private updateStats;
    /**
     * Increment hit counter for a cache entry
     */
    private incrementHitCounter;
    /**
     * Update project index
     */
    private updateProjectIndex;
    /**
     * Check if project is over size limit
     */
    private isOverSizeLimit;
    /**
     * Evict oldest entries for a project
     */
    private evictOldestEntries;
    /**
     * Cleanup expired entries
     */
    private cleanupExpiredEntries;
    /**
     * Compress data
     */
    private compress;
    /**
     * Decompress data
     */
    private decompress;
    /**
     * Reset global statistics
     */
    private resetGlobalStats;
    /**
     * Get total entries count
     */
    private getTotalEntries;
    /**
     * Get total cache size
     */
    private getTotalSize;
    /**
     * Warm up cache for a project
     */
    warmUpCache(projectId: string, files: Array<{
        path: string;
        content: string;
    }>): Promise<void>;
}
export declare const projectCacheService: ProjectCacheService;
//# sourceMappingURL=projectCacheService.d.ts.map