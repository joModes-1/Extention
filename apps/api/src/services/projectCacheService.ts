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
export class ProjectCacheService {
  private redis: Redis;
  private config: ProjectCacheConfig;
  private stats: Map<string, ProjectStats>;
  private cleanupTimer: NodeJS.Timeout | null = null;
  private statsCleanupTimer: NodeJS.Timeout | null = null;
  private globalStats: {
    hits: number;
    misses: number;
    totalLatency: number;
    operations: number;
  };
  // FIX: Maximum number of projects to track stats for to prevent unbounded growth
  private readonly MAX_TRACKED_PROJECTS = 10000;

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
    this.initializeStatsCleanupJob();
  }

  /**
   * Stop the service and cleanup resources
   */
  public stop(): void {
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
  private initializeCleanupJob(): void {
    // Run cleanup every hour
    // FIX: Add catch block to prevent unhandled promise rejections
    this.cleanupTimer = setInterval(async () => {
      try {
        await this.cleanupExpiredEntries();
      } catch (error) {
        logger.error('Cleanup job failed:', error);
        // Don't throw - let the timer continue
      }
    }, 3600000);
  }

  private initializeStatsCleanupJob(): void {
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
          logger.warn(`Stats map exceeded limit, removed ${toRemove.length} oldest project stats`);
        }
        
        // Remove stale entries older than 24 hours
        for (const [projectId, stats] of this.stats.entries()) {
          const last = stats.lastAccess?.getTime?.() ?? 0;
          if (last > 0 && now - last > STATS_MAX_AGE_MS) {
            this.stats.delete(projectId);
          }
        }
      } catch (error) {
        logger.warn('Stats cleanup error', { error: (error as any)?.message });
      }
    }, 60 * 60 * 1000);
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
      .digest('hex');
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
      let entry: CacheEntry;
      try {
        entry = JSON.parse(cached);
      } catch (error) {
        logger.warn('Cache entry JSON parse failed; treating as miss', {
          projectId,
          key,
          error: (error as any)?.message
        });
        return null;
      }

      // Update hit counter
      await this.incrementHitCounter(key, entry);

      // Decompress if needed
      if (entry?.metadata?.compressed && entry.validationResults) {
        try {
          entry.validationResults = await this.decompress(entry.validationResults);
        } catch (error) {
          logger.warn('Cache entry decompression failed; treating as miss', {
            projectId,
            key,
            error: (error as any)?.message
          });
          return null;
        }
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
      if (await this.isOverSizeLimit()) {
        await this.evictOldestEntries();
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
          hits: 0,
          compressed: this.config.compressionEnabled
        }
      };

      // Store in Redis with TTL
      if (ttl > 0) {
        await this.redis.setex(key, ttl, JSON.stringify(entry));
      } else {
        await this.redis.set(key, JSON.stringify(entry));
      }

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
    await this.redis.sadd('index:all', key);
  }

  /**
   * Check if project is over size limit
   */
  private async isOverSizeLimit(): Promise<boolean> {
    const keys = await this.redis.smembers('index:all');
    if (keys.length === 0) return false;

    let totalSize = 0;
    for (const key of keys) {
      const cached = await this.redis.get(key);
      if (!cached) continue;
      try {
        const entry: CacheEntry = JSON.parse(cached);
        totalSize += entry?.metadata?.size ?? 0;
      } catch {
        // Ignore parse errors here; get() will handle them.
      }
    }

    return totalSize > this.config.maxCacheSize;
  }

  /**
   * Evict oldest entries for a project
   */
  private async evictOldestEntries(): Promise<void> {
    const keys = await this.redis.smembers('index:all');
    if (keys.length === 0) return;

    const entries: CacheEntry[] = [];
    for (const key of keys) {
      const cached = await this.redis.get(key);
      if (!cached) continue;
      try {
        const entry: CacheEntry = JSON.parse(cached);
        entries.push(entry);
      } catch {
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

    logger.info(`Evicted ${evictCount} oldest cache entries (global)`);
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
  process.env.REDIS_URL ? new Redis(process.env.REDIS_URL, {
    keepAlive: 10000,
    family: 4
  }) : new Redis({
    keepAlive: 10000,
    family: 4
  })
);
