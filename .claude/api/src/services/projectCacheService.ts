import Redis from 'ioredis';
import crypto from 'crypto';
import { logger } from '../config/logger';
import * as zlib from 'zlib';
import { promisify } from 'util';

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

export interface ProjectCacheConfig {
  enabled: boolean;
  ttl: number; // Time to live in seconds
  maxCacheSize: number; // Max size in bytes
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
export class ProjectCacheService {
  private redis: Redis;
  private config: ProjectCacheConfig;
  private stats: Map<string, ProjectStats>;
  private cleanupTimer: NodeJS.Timeout | null = null;
  private globalStats: {
    hits: number;
    misses: number;
    totalLatency: number;
    operations: number;
  };

  constructor(redis: Redis, config?: Partial<ProjectCacheConfig>) {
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
  public stop(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }

  /**
   * Initialize periodic cleanup job
   */
  private initializeCleanupJob(): void {
    // Run cleanup every hour
    this.cleanupTimer = setInterval(async () => {
      await this.cleanupExpiredEntries();
    }, 3600000);
  }

  /**
   * Generate cache key for content
   */
  private generateCacheKey(
    projectId: string,
    content: string,
    validatorType: string,
    options?: {
      validatorVersion?: string;
      rulesVersion?: string;
    }
  ): string {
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
  private generateContentHash(content: string): string {
    return crypto
      .createHash('sha256')
      .update(content)
      .digest('hex')
      .substring(0, 16);
  }

  /**
   * Get cached validation results
   */
  public async get(
    projectId: string,
    content: string,
    validatorType: string,
    options?: {
      validatorVersion?: string;
      rulesVersion?: string;
    }
  ): Promise<any | null> {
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
      const entry: CacheEntry = JSON.parse(cached);

      // Update hit counter
      await this.incrementHitCounter(key, entry);

      // Decompress if needed
      if (this.config.compressionEnabled && entry.validationResults) {
        entry.validationResults = await this.decompress(entry.validationResults);
      }

      logger.debug(`Cache hit for project ${projectId}, key: ${key}`);
      return entry.validationResults;
    } catch (error) {
      logger.error('Cache get error:', error);
      return null;
    }
  }

  /**
   * Set cached validation results
   */
  public async set(
    projectId: string,
    content: string,
    validatorType: string,
    validationResults: any,
    options?: {
      validatorVersion?: string;
      rulesVersion?: string;
      ttl?: number;
    }
  ): Promise<void> {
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

      const entry: CacheEntry = {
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

      logger.debug(`Cache set for project ${projectId}, key: ${key}, TTL: ${ttl}s`);
    } catch (error) {
      logger.error('Cache set error:', error);
    }
  }

  /**
   * Clear cache for a specific project
   */
  public async clearProjectCache(projectId: string): Promise<number> {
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

      logger.info(`Cleared ${keys.length} cache entries for project ${projectId}`);
      return keys.length;
    } catch (error) {
      logger.error('Clear project cache error:', error);
      return 0;
    }
  }

  /**
   * Clear all cache
   */
  public async clearAllCache(): Promise<number> {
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

      logger.info(`Cleared ${keys.length} total cache entries`);
      return keys.length;
    } catch (error) {
      logger.error('Clear all cache error:', error);
      return 0;
    }
  }

  /**
   * Get cache statistics
   */
  public getCacheStats(): CacheStats {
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
  private updateStats(projectId: string, isHit: boolean, latency: number): void {
    // Update global stats
    this.globalStats.operations++;
    this.globalStats.totalLatency += latency;
    
    if (isHit) {
      this.globalStats.hits++;
    } else {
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

    const projectStats = this.stats.get(projectId)!;
    projectStats.lastAccess = new Date();
    
    if (isHit) {
      projectStats.hits++;
    } else {
      projectStats.misses++;
    }
  }

  /**
   * Increment hit counter for a cache entry
   */
  private async incrementHitCounter(key: string, entry: CacheEntry): Promise<void> {
    entry.metadata.hits++;
    // Get remaining TTL to preserve it
    const ttl = await this.redis.ttl(key);
    if (ttl > 0) {
      await this.redis.setex(key, ttl, JSON.stringify(entry));
    } else {
      await this.redis.set(key, JSON.stringify(entry));
    }
  }

  /**
   * Update project index
   */
  private async updateProjectIndex(projectId: string, key: string): Promise<void> {
    const indexKey = `index:project:${projectId}`;
    await this.redis.sadd(indexKey, key);
  }

  /**
   * Check if project is over size limit
   */
  private async isOverSizeLimit(projectId: string): Promise<boolean> {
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
  private async evictOldestEntries(projectId: string): Promise<void> {
    const indexKey = `index:project:${projectId}`;
    const keys = await this.redis.smembers(indexKey);
    
    // Get all entries with timestamps
    const entries: Array<{ key: string; timestamp: number }> = [];
    
    for (const key of keys) {
      const entryStr = await this.redis.get(key);
      if (entryStr) {
        const entry: CacheEntry = JSON.parse(entryStr);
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

    logger.info(`Evicted ${toRemove} oldest entries for project ${projectId}`);
  }

  /**
   * Cleanup expired entries
   */
  private async cleanupExpiredEntries(): Promise<void> {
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
        logger.info(`Cleaned up ${cleaned} expired cache entries`);
      }
    } catch (error) {
      logger.error('Cleanup error:', error);
    }
  }

  /**
   * Compress data
   */
  private async compress(data: any): Promise<string> {
    const json = JSON.stringify(data);
    const compressed = await gzip(json);
    return compressed.toString('base64');
  }

  /**
   * Decompress data
   */
  private async decompress(data: string): Promise<any> {
    const buffer = Buffer.from(data, 'base64');
    const decompressed = await gunzip(buffer);
    return JSON.parse(decompressed.toString());
  }

  /**
   * Reset global statistics
   */
  private resetGlobalStats(): void {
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
  private getTotalEntries(): number {
    let total = 0;
    for (const stats of this.stats.values()) {
      total += stats.entries;
    }
    return total;
  }

  /**
   * Get total cache size
   */
  private getTotalSize(): number {
    let total = 0;
    for (const stats of this.stats.values()) {
      total += stats.size;
    }
    return total;
  }

  /**
   * Warm up cache for a project
   */
  public async warmUpCache(projectId: string, files: Array<{ path: string; content: string }>): Promise<void> {
    logger.info(`Warming up cache for project ${projectId} with ${files.length} files`);
    
    for (const file of files) {
      // This would typically trigger validation and cache the results
      // Implementation depends on the validation service
    }
  }
}

// Export singleton instance
export const projectCacheService = new ProjectCacheService(
  process.env.REDIS_URL ? new Redis(process.env.REDIS_URL) : new Redis()
);
