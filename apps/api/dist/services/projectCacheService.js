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
    globalStats;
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
    }
    /**
     * Stop the service and cleanup resources
     */
    stop() {
        if (this.cleanupTimer) {
            clearInterval(this.cleanupTimer);
            this.cleanupTimer = null;
        }
    }
    /**
     * Initialize periodic cleanup job
     */
    initializeCleanupJob() {
        // Run cleanup every hour
        this.cleanupTimer = setInterval(async () => {
            await this.cleanupExpiredEntries();
        }, 3600000);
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
            .digest('hex')
            .substring(0, 16);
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
            const entry = JSON.parse(cached);
            // Update hit counter
            await this.incrementHitCounter(key, entry);
            // Decompress if needed
            if (this.config.compressionEnabled && entry.validationResults) {
                entry.validationResults = await this.decompress(entry.validationResults);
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
            if (await this.isOverSizeLimit(projectId)) {
                await this.evictOldestEntries(projectId);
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
                    hits: 0
                }
            };
            // Store in Redis with TTL
            await this.redis.setex(key, ttl, JSON.stringify(entry));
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
    }
    /**
     * Check if project is over size limit
     */
    async isOverSizeLimit(projectId) {
        const indexKey = `index:project:${projectId}`;
        const keys = await this.redis.smembers(indexKey);
        let totalSize = 0;
        for (const key of keys) {
            const entry = await this.redis.get(key);
            if (entry) {
                totalSize += entry.length;
            }
        }
        return totalSize > this.config.maxCacheSize;
    }
    /**
     * Evict oldest entries for a project
     */
    async evictOldestEntries(projectId) {
        const indexKey = `index:project:${projectId}`;
        const keys = await this.redis.smembers(indexKey);
        // Get all entries with timestamps
        const entries = [];
        for (const key of keys) {
            const entryStr = await this.redis.get(key);
            if (entryStr) {
                const entry = JSON.parse(entryStr);
                entries.push({
                    key,
                    timestamp: entry.metadata.timestamp
                });
            }
        }
        // Sort by timestamp (oldest first)
        entries.sort((a, b) => a.timestamp - b.timestamp);
        // Remove oldest 25% of entries
        const toRemove = Math.ceil(entries.length * 0.25);
        for (let i = 0; i < toRemove; i++) {
            await this.redis.del(entries[i].key);
            await this.redis.srem(indexKey, entries[i].key);
        }
        logger_1.logger.info(`Evicted ${toRemove} oldest entries for project ${projectId}`);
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
exports.projectCacheService = new ProjectCacheService(process.env.REDIS_URL ? new ioredis_1.default(process.env.REDIS_URL) : new ioredis_1.default());
//# sourceMappingURL=projectCacheService.js.map