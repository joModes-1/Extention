"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.projectCacheService = exports.ProjectCacheService = void 0;
const ioredis_1 = __importDefault(require("ioredis"));
const crypto_1 = __importDefault(require("crypto"));
const logger_1 = require("../config/logger");
const zlib = __importStar(require("zlib"));
const util_1 = require("util");
const gzip = (0, util_1.promisify)(zlib.gzip);
const gunzip = (0, util_1.promisify)(zlib.gunzip);
/**
 * Project-Level Caching Service
 * Manages Redis-based caching for validation results per project
 */
class ProjectCacheService {
    redis;
    config;
    stats;
    cleanupTimer = null;
    statsCleanupTimer = null;
    globalStats;
    // FIX: Maximum number of projects to track stats for to prevent unbounded growth
    MAX_TRACKED_PROJECTS = 10000;
    constructor(redis, config) {
        this.redis = redis;
        this.config = {
            enabled: true,
            ttl: 3600, // 1 hour default
            maxCacheSize: 100 * 1024 * 1024, // 100MB default
            compressionEnabled: true,
            versionTracking: true,
            ...config
        };
        this.stats = new Map();
        this.globalStats = {
            hits: 0,
            misses: 0,
            totalLatency: 0,
            operations: 0
        };
        this.initializeCleanupJob();
        this.initializeStatsCleanupJob();
    }
    /**
     * Stop the service and cleanup resources
     */
    stop() {
        if (this.cleanupTimer) {
            clearInterval(this.cleanupTimer);
            this.cleanupTimer = null;
        }
        if (this.statsCleanupTimer) {
            clearInterval(this.statsCleanupTimer);
            this.statsCleanupTimer = null;
        }
    }
    /**
     * Initialize periodic cleanup job
     */
    initializeCleanupJob() {
        // Run cleanup every hour
        // FIX: Add catch block to prevent unhandled promise rejections
        this.cleanupTimer = setInterval(async () => {
            try {
                await this.cleanupExpiredEntries();
            }
            catch (error) {
                logger_1.logger.error('Cleanup job failed:', error);
                // Don't throw - let the timer continue
            }
        }, 3600000);
    }
    initializeStatsCleanupJob() {
        // Prevent unbounded growth of the in-memory per-project stats map.
        // This does not affect cached results in Redis.
        this.statsCleanupTimer = setInterval(() => {
            try {
                const now = Date.now();
                const STATS_MAX_AGE_MS = 24 * 60 * 60 * 1000;
                // FIX: If stats map exceeds max size, clear oldest entries first
                if (this.stats.size > this.MAX_TRACKED_PROJECTS) {
                    const sortedByAccess = Array.from(this.stats.entries())
                        .sort((a, b) => (a[1].lastAccess?.getTime() ?? 0) - (b[1].lastAccess?.getTime() ?? 0));
                    const toRemove = sortedByAccess.slice(0, this.stats.size - this.MAX_TRACKED_PROJECTS);
                    for (const [projectId] of toRemove) {
                        this.stats.delete(projectId);
                    }
                    logger_1.logger.warn(`Stats map exceeded limit, removed ${toRemove.length} oldest project stats`);
                }
                // Remove stale entries older than 24 hours
                for (const [projectId, stats] of this.stats.entries()) {
                    const last = stats.lastAccess?.getTime?.() ?? 0;
                    if (last > 0 && now - last > STATS_MAX_AGE_MS) {
                        this.stats.delete(projectId);
                    }
                }
            }
            catch (error) {
                logger_1.logger.warn('Stats cleanup error', { error: error?.message });
            }
        }, 60 * 60 * 1000);
    }
    /**
     * Generate cache key for content
     */
    generateCacheKey(projectId, content, validatorType, options) {
        const hash = this.generateContentHash(content);
        const parts = [
            'cache',
            'project',
            projectId,
            validatorType,
            hash
        ];
        if (this.config.versionTracking) {
            if (options?.validatorVersion) {
                parts.push(`v${options.validatorVersion}`);
            }
            if (options?.rulesVersion) {
                parts.push(`r${options.rulesVersion}`);
            }
        }
        return parts.join(':');
    }
    /**
     * Generate content hash
     */
    generateContentHash(content) {
        return crypto_1.default
            .createHash('sha256')
            .update(content)
            .digest('hex');
    }
    /**
     * Get cached validation results
     */
    async get(projectId, content, validatorType, options) {
        if (!this.config.enabled) {
            return null;
        }
        const startTime = Date.now();
        const key = this.generateCacheKey(projectId, content, validatorType, options);
        try {
            const cached = await this.redis.get(key);
            const latency = Date.now() - startTime;
            this.updateStats(projectId, cached !== null, latency);
            if (!cached) {
                return null;
            }
            // Parse cached data
            let entry;
            try {
                entry = JSON.parse(cached);
            }
            catch (error) {
                logger_1.logger.warn('Cache entry JSON parse failed; treating as miss', {
                    projectId,
                    key,
                    error: error?.message
                });
                return null;
            }
            // Update hit counter
            await this.incrementHitCounter(key, entry);
            // Decompress if needed
            if (entry?.metadata?.compressed && entry.validationResults) {
                try {
                    entry.validationResults = await this.decompress(entry.validationResults);
                }
                catch (error) {
                    logger_1.logger.warn('Cache entry decompression failed; treating as miss', {
                        projectId,
                        key,
                        error: error?.message
                    });
                    return null;
                }
            }
            logger_1.logger.debug(`Cache hit for project ${projectId}, key: ${key}`);
            return entry.validationResults;
        }
        catch (error) {
            logger_1.logger.error('Cache get error:', error);
            return null;
        }
    }
    /**
     * Set cached validation results
     */
    async set(projectId, content, validatorType, validationResults, options) {
        if (!this.config.enabled) {
            return;
        }
        const key = this.generateCacheKey(projectId, content, validatorType, options);
        const ttl = options?.ttl || this.config.ttl;
        try {
            // Check cache size before adding
            if (await this.isOverSizeLimit()) {
                await this.evictOldestEntries();
            }
            // Compress if needed
            const dataToCache = this.config.compressionEnabled
                ? await this.compress(validationResults)
                : validationResults;
            const entry = {
                key,
                projectId,
                contentHash: this.generateContentHash(content),
                validationResults: dataToCache,
                metadata: {
                    validatorVersion: options?.validatorVersion || '1.0.0',
                    rulesVersion: options?.rulesVersion || '1.0.0',
                    timestamp: Date.now(),
                    size: JSON.stringify(dataToCache).length,
                    hits: 0,
                    compressed: this.config.compressionEnabled
                }
            };
            // Store in Redis with TTL
            if (ttl > 0) {
                await this.redis.setex(key, ttl, JSON.stringify(entry));
            }
            else {
                await this.redis.set(key, JSON.stringify(entry));
            }
            // Update project index
            await this.updateProjectIndex(projectId, key);
            logger_1.logger.debug(`Cache set for project ${projectId}, key: ${key}, TTL: ${ttl}s`);
        }
        catch (error) {
            logger_1.logger.error('Cache set error:', error);
        }
    }
    /**
     * Clear cache for a specific project
     */
    async clearProjectCache(projectId) {
        try {
            const pattern = `cache:project:${projectId}:*`;
            const keys = await this.redis.keys(pattern);
            if (keys.length === 0) {
                return 0;
            }
            // Delete all keys
            await this.redis.del(...keys);
            // Clear project index
            await this.redis.del(`index:project:${projectId}`);
            // Reset project stats
            this.stats.delete(projectId);
            logger_1.logger.info(`Cleared ${keys.length} cache entries for project ${projectId}`);
            return keys.length;
        }
        catch (error) {
            logger_1.logger.error('Clear project cache error:', error);
            return 0;
        }
    }
    /**
     * Clear all cache
     */
    async clearAllCache() {
        try {
            const pattern = 'cache:project:*';
            const keys = await this.redis.keys(pattern);
            if (keys.length === 0) {
                return 0;
            }
            // Delete all cache keys
            await this.redis.del(...keys);
            // Clear all indexes
            const indexKeys = await this.redis.keys('index:project:*');
            if (indexKeys.length > 0) {
                await this.redis.del(...indexKeys);
            }
            // Reset stats
            this.stats.clear();
            this.resetGlobalStats();
            logger_1.logger.info(`Cleared ${keys.length} total cache entries`);
            return keys.length;
        }
        catch (error) {
            logger_1.logger.error('Clear all cache error:', error);
            return 0;
        }
    }
    /**
     * Get cache statistics
     */
    getCacheStats() {
        const hitRate = this.globalStats.operations > 0
            ? this.globalStats.hits / this.globalStats.operations
            : 0;
        const missRate = this.globalStats.operations > 0
            ? this.globalStats.misses / this.globalStats.operations
            : 0;
        const averageLatency = this.globalStats.operations > 0
            ? this.globalStats.totalLatency / this.globalStats.operations
            : 0;
        return {
            totalEntries: this.getTotalEntries(),
            totalSize: this.getTotalSize(),
            hitRate,
            missRate,
            averageLatency,
            projectStats: this.stats
        };
    }
    /**
     * Update statistics
     */
    updateStats(projectId, isHit, latency) {
        // Update global stats
        this.globalStats.operations++;
        this.globalStats.totalLatency += latency;
        if (isHit) {
            this.globalStats.hits++;
        }
        else {
            this.globalStats.misses++;
        }
        // Update project stats
        if (!this.stats.has(projectId)) {
            // FIX: If at limit, don't track new projects (LRU behavior)
            if (this.stats.size >= this.MAX_TRACKED_PROJECTS) {
                // Don't track this project, just update global stats
                return;
            }
            this.stats.set(projectId, {
                projectId,
                entries: 0,
                size: 0,
                hits: 0,
                misses: 0,
                lastAccess: new Date()
            });
        }
        const projectStats = this.stats.get(projectId);
        projectStats.lastAccess = new Date();
        if (isHit) {
            projectStats.hits++;
        }
        else {
            projectStats.misses++;
        }
    }
    /**
     * Increment hit counter for a cache entry
     */
    async incrementHitCounter(key, entry) {
        entry.metadata.hits++;
        // Get remaining TTL to preserve it
        const ttl = await this.redis.ttl(key);
        if (ttl > 0) {
            await this.redis.setex(key, ttl, JSON.stringify(entry));
        }
        else {
            await this.redis.set(key, JSON.stringify(entry));
        }
    }
    /**
     * Update project index
     */
    async updateProjectIndex(projectId, key) {
        const indexKey = `index:project:${projectId}`;
        await this.redis.sadd(indexKey, key);
        await this.redis.sadd('index:all', key);
    }
    /**
     * Check if project is over size limit
     */
    async isOverSizeLimit() {
        const keys = await this.redis.smembers('index:all');
        if (keys.length === 0)
            return false;
        let totalSize = 0;
        for (const key of keys) {
            const cached = await this.redis.get(key);
            if (!cached)
                continue;
            try {
                const entry = JSON.parse(cached);
                totalSize += entry?.metadata?.size ?? 0;
            }
            catch {
                // Ignore parse errors here; get() will handle them.
            }
        }
        return totalSize > this.config.maxCacheSize;
    }
    /**
     * Evict oldest entries for a project
     */
    async evictOldestEntries() {
        const keys = await this.redis.smembers('index:all');
        if (keys.length === 0)
            return;
        const entries = [];
        for (const key of keys) {
            const cached = await this.redis.get(key);
            if (!cached)
                continue;
            try {
                const entry = JSON.parse(cached);
                entries.push(entry);
            }
            catch {
                // If corrupted, drop from indexes so it stops contributing to size.
                await this.redis.srem('index:all', key);
            }
        }
        entries.sort((a, b) => (a?.metadata?.timestamp ?? 0) - (b?.metadata?.timestamp ?? 0));
        const evictCount = Math.max(1, Math.floor(entries.length * 0.1));
        const entriesToEvict = entries.slice(0, evictCount);
        for (const entry of entriesToEvict) {
            await this.redis.del(entry.key);
            await this.redis.srem('index:all', entry.key);
            await this.redis.srem(`index:project:${entry.projectId}`, entry.key);
        }
        logger_1.logger.info(`Evicted ${evictCount} oldest cache entries (global)`);
    }
    /**
     * Cleanup expired entries
     */
    async cleanupExpiredEntries() {
        try {
            const pattern = 'cache:project:*';
            const keys = await this.redis.keys(pattern);
            let cleaned = 0;
            for (const key of keys) {
                const ttl = await this.redis.ttl(key);
                if (ttl === -2) { // Key doesn't exist anymore
                    cleaned++;
                }
            }
            if (cleaned > 0) {
                logger_1.logger.info(`Cleaned up ${cleaned} expired cache entries`);
            }
        }
        catch (error) {
            logger_1.logger.error('Cleanup error:', error);
        }
    }
    /**
     * Compress data
     */
    async compress(data) {
        const json = JSON.stringify(data);
        const compressed = await gzip(json);
        return compressed.toString('base64');
    }
    /**
     * Decompress data
     */
    async decompress(data) {
        const buffer = Buffer.from(data, 'base64');
        const decompressed = await gunzip(buffer);
        return JSON.parse(decompressed.toString());
    }
    /**
     * Reset global statistics
     */
    resetGlobalStats() {
        this.globalStats = {
            hits: 0,
            misses: 0,
            totalLatency: 0,
            operations: 0
        };
    }
    /**
     * Get total entries count
     */
    getTotalEntries() {
        let total = 0;
        for (const stats of this.stats.values()) {
            total += stats.entries;
        }
        return total;
    }
    /**
     * Get total cache size
     */
    getTotalSize() {
        let total = 0;
        for (const stats of this.stats.values()) {
            total += stats.size;
        }
        return total;
    }
    /**
     * Warm up cache for a project
     */
    async warmUpCache(projectId, files) {
        logger_1.logger.info(`Warming up cache for project ${projectId} with ${files.length} files`);
        for (const file of files) {
            // This would typically trigger validation and cache the results
            // Implementation depends on the validation service
        }
    }
}
exports.ProjectCacheService = ProjectCacheService;
// Export singleton instance
exports.projectCacheService = new ProjectCacheService(process.env.REDIS_URL ? new ioredis_1.default(process.env.REDIS_URL, {
    keepAlive: 10000,
    family: 4
}) : new ioredis_1.default({
    keepAlive: 10000,
    family: 4
}));
//# sourceMappingURL=projectCacheService.js.map