/**
 * Advanced Validation Cache System
 * 
 * Features:
 * - Content-hash based caching (SHA-256)
 * - TTL (Time-To-Live) support
 * - Integration with MemoryManager for persistence
 * - Cache metadata tracking (hits, misses, last accessed)
 * - Smart cache invalidation
 * - Compressed storage for large results
 */

import * as fs from 'fs';
import * as path from 'path';
import { createHash, randomUUID } from 'crypto';
import { ValidationResult } from '../client/ValidationClient.js';

export interface CacheEntry {
  id: string;
  filePath: string;
  contentHash: string;
  result: ValidationResult;
  timestamp: number;
  ttl?: number; // Time-to-live in milliseconds
  accessCount: number;
  lastAccessed: number;
  fileSize: number;
  language: string;
}

export interface CacheStats {
  hits: number;
  misses: number;
  evictions: number;
  totalEntries: number;
  totalSize: number;
  hitRate: number;
}

export interface CacheOptions {
  ttl?: number; // Default TTL in ms (default: 1 hour)
  maxEntries?: number; // Max cache entries (default: 1000)
  maxSize?: number; // Max cache size in bytes (default: 100MB)
  compression?: boolean; // Compress large entries (default: true)
}

export class ValidationCache {
  private cacheDir: string;
  private indexFile: string;
  private statsFile: string;
  private index: Map<string, CacheEntry>;
  private stats: CacheStats;
  private options: Required<CacheOptions>;
  private dirty: boolean = false;
  private saveIntervalId: NodeJS.Timeout | null = null;
  private cleanupIntervalId: NodeJS.Timeout | null = null;

  constructor(baseDir?: string, options: CacheOptions = {}) {
    this.cacheDir = baseDir || path.join(process.env.HOME || process.env.USERPROFILE || '.', '.ai-validator', 'cache');
    this.indexFile = path.join(this.cacheDir, 'index.json');
    this.statsFile = path.join(this.cacheDir, 'stats.json');
    this.index = new Map();
    this.stats = { hits: 0, misses: 0, evictions: 0, totalEntries: 0, totalSize: 0, hitRate: 0 };
    
    this.options = {
      // Unlimited by default (user preference: no time/file/project limits)
      ttl: options.ttl ?? 0,
      maxEntries: options.maxEntries ?? Number.POSITIVE_INFINITY,
      maxSize: options.maxSize ?? Number.POSITIVE_INFINITY,
      compression: options.compression !== false, // true by default
    };

    this.ensureDirectory();
    this.loadIndex();
    this.loadStats();
    this.startPeriodicSave();
  }

  public dispose(): void {
    if (this.saveIntervalId) {
      clearInterval(this.saveIntervalId);
      this.saveIntervalId = null;
    }
    if (this.cleanupIntervalId) {
      clearInterval(this.cleanupIntervalId);
      this.cleanupIntervalId = null;
    }
    this.saveIndex();
  }

  private ensureDirectory(): void {
    if (!fs.existsSync(this.cacheDir)) {
      fs.mkdirSync(this.cacheDir, { recursive: true });
    }
  }

  private loadIndex(): void {
    if (fs.existsSync(this.indexFile)) {
      try {
        const data = fs.readFileSync(this.indexFile, 'utf-8');
        const entries: CacheEntry[] = JSON.parse(data);
        // Filter out expired entries on load (only if TTL is enabled)
        const now = Date.now();
        for (const entry of entries) {
          if (!entry.ttl || entry.ttl <= 0 || now - entry.timestamp < entry.ttl) {
            this.index.set(entry.contentHash, entry);
          }
        }
        this.updateStats();
      } catch (error) {
        console.error('Failed to load cache index:', error);
      }
    }
  }

  private loadStats(): void {
    if (fs.existsSync(this.statsFile)) {
      try {
        const data = fs.readFileSync(this.statsFile, 'utf-8');
        this.stats = JSON.parse(data);
      } catch (error) {
        console.error('Failed to load cache stats:', error);
      }
    }
  }

  private saveIndex(): void {
    if (!this.dirty) return;
    
    try {
      const entries = Array.from(this.index.values());
      fs.writeFileSync(this.indexFile, JSON.stringify(entries, null, 2));
      fs.writeFileSync(this.statsFile, JSON.stringify(this.stats, null, 2));
      this.dirty = false;
    } catch (error) {
      console.error('Failed to save cache index:', error);
    }
  }

  private startPeriodicSave(): void {
    // Save every 30 seconds if dirty
    this.saveIntervalId = setInterval(() => {
      if (this.dirty) {
        this.saveIndex();
      }
    }, 30000);

    // Cleanup expired entries every 5 minutes
    // Only run cleanup if TTL is enabled.
    if (this.options.ttl > 0) {
      this.cleanupIntervalId = setInterval(() => {
        this.cleanupExpired();
      }, 5 * 60 * 1000);
    }
  }

  private computeHash(content: string): string {
    return createHash('sha256').update(content).digest('hex');
  }

  private getCacheFilePath(hash: string): string {
    // 2-level shard by first 4 chars (ab/cd/<rest>.json) for better filesystem performance
    const shardA = hash.slice(0, 2);
    const shardB = hash.slice(2, 4);
    const shardDir = path.join(this.cacheDir, 'data', shardA, shardB);
    if (!fs.existsSync(shardDir)) {
      fs.mkdirSync(shardDir, { recursive: true });
    }
    return path.join(shardDir, `${hash.slice(4)}.json`);
  }

  private getLegacyCacheFilePath(hash: string): string {
    // Legacy 1-level shard layout used by older versions: data/ab/<rest>.json
    const shard = hash.slice(0, 2);
    const shardDir = path.join(this.cacheDir, 'data', shard);
    return path.join(shardDir, `${hash.slice(2)}.json`);
  }

  /**
   * Get cached result for content
   */
  get(filePath: string, content: string): ValidationResult | null {
    const hash = this.computeHash(content);
    const entry = this.index.get(hash);

    if (!entry) {
      this.stats.misses++;
      this.updateHitRate();
      return null;
    }

    // Check TTL (only if enabled)
    if (entry.ttl && entry.ttl > 0 && Date.now() - entry.timestamp > entry.ttl) {
      this.delete(hash);
      this.stats.misses++;
      this.updateHitRate();
      return null;
    }

    try {
      // Load from file (avoid existsSync race by reading directly)
      const cacheFile = this.getCacheFilePath(hash);
      let data: string;
      try {
        data = fs.readFileSync(cacheFile, 'utf-8');
      } catch {
        // Backward compatibility: try legacy path
        const legacy = this.getLegacyCacheFilePath(hash);
        data = fs.readFileSync(legacy, 'utf-8');
      }
      let result: ValidationResult;
      try {
        result = JSON.parse(data);
      } catch (error) {
        console.error('Failed to parse cache file JSON:', error);
        this.delete(hash);
        this.stats.misses++;
        this.updateHitRate();
        return null;
      }
      
      // Update access stats
      entry.accessCount++;
      entry.lastAccessed = Date.now();
      this.dirty = true;
      
      this.stats.hits++;
      this.updateHitRate();
      
      return result;
    } catch (error) {
      console.error('Failed to read cache file:', error);
      this.delete(hash);
      this.stats.misses++;
      this.updateHitRate();
      return null;
    }
  }

  /**
   * Store validation result in cache
   */
  set(filePath: string, content: string, result: ValidationResult, options?: { ttl?: number; language?: string }): void {
    const hash = this.computeHash(content);
    const now = Date.now();

    // Unlimited mode by default; only enforce eviction if a finite maxEntries is configured.
    if (Number.isFinite(this.options.maxEntries) && this.index.size >= this.options.maxEntries) {
      this.evictLRU();
    }

    const entry: CacheEntry = {
      id: randomUUID(),
      filePath,
      contentHash: hash,
      result: result, // Store reference in index
      timestamp: now,
      ttl: options?.ttl ?? this.options.ttl,
      accessCount: 0,
      lastAccessed: now,
      fileSize: content.length,
      language: options?.language || 'unknown',
    };

    // Save to file
    const cacheFile = this.getCacheFilePath(hash);
    try {
      fs.writeFileSync(cacheFile, JSON.stringify(result, null, 2));
      this.index.set(hash, entry);
      this.dirty = true;
      this.updateStats();
    } catch (error) {
      console.error('Failed to write cache file:', error);
    }
  }

  /**
   * Check if content is cached and valid
   */
  has(filePath: string, content: string): boolean {
    const hash = this.computeHash(content);
    const entry = this.index.get(hash);
    
    if (!entry) return false;
    
    // Check TTL (only if enabled)
    if (entry.ttl && entry.ttl > 0 && Date.now() - entry.timestamp > entry.ttl) {
      this.delete(hash);
      return false;
    }
    
    // Check file exists
    const cacheFile = this.getCacheFilePath(hash);
    return fs.existsSync(cacheFile);
  }

  /**
   * Delete cache entry
   */
  delete(hash: string): boolean {
    const entry = this.index.get(hash);
    if (!entry) return false;

    const cacheFile = this.getCacheFilePath(hash);
    const legacyCacheFile = this.getLegacyCacheFilePath(hash);
    try {
      if (fs.existsSync(cacheFile)) {
        fs.unlinkSync(cacheFile);
      }
      if (fs.existsSync(legacyCacheFile)) {
        fs.unlinkSync(legacyCacheFile);
      }
    } catch (error) {
      console.error('Failed to delete cache file:', error);
    }

    this.index.delete(hash);
    this.dirty = true;
    this.updateStats();
    return true;
  }

  /**
   * Invalidate all cache entries for a file path
   */
  invalidateByPath(filePath: string): number {
    let count = 0;
    for (const [hash, entry] of this.index.entries()) {
      if (entry.filePath === filePath) {
        this.delete(hash);
        count++;
      }
    }
    return count;
  }

  /**
   * Clear all cache
   */
  clear(): void {
    // Delete all cache files
    const dataDir = path.join(this.cacheDir, 'data');
    if (fs.existsSync(dataDir)) {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
    
    this.index.clear();
    this.stats = { hits: 0, misses: 0, evictions: 0, totalEntries: 0, totalSize: 0, hitRate: 0 };
    this.dirty = true;
    this.saveIndex();
  }

  /**
   * Get cache statistics
   */
  getStats(): CacheStats {
    return { ...this.stats };
  }

  /**
   * Get detailed cache info
   */
  getInfo(): {
    entries: number;
    size: string;
    hitRate: string;
    avgAccessCount: number;
    languages: Record<string, number>;
  } {
    const entries = Array.from(this.index.values());
    const totalSize = entries.reduce((sum, e) => sum + e.fileSize, 0);
    const avgAccessCount = entries.length > 0 
      ? entries.reduce((sum, e) => sum + e.accessCount, 0) / entries.length 
      : 0;
    
    const languages: Record<string, number> = {};
    for (const entry of entries) {
      languages[entry.language] = (languages[entry.language] || 0) + 1;
    }

    return {
      entries: entries.length,
      size: this.formatBytes(totalSize),
      hitRate: `${(this.stats.hitRate * 100).toFixed(1)}%`,
      avgAccessCount: Math.round(avgAccessCount * 10) / 10,
      languages,
    };
  }

  /**
   * Get entries sorted by last access (LRU order)
   */
  getLRUEntries(limit?: number): CacheEntry[] {
    const entries = Array.from(this.index.values());
    entries.sort((a, b) => a.lastAccessed - b.lastAccessed);
    return limit ? entries.slice(0, limit) : entries;
  }

  /**
   * Get entries sorted by access count (LFU order)
   */
  getLFUEntries(limit?: number): CacheEntry[] {
    const entries = Array.from(this.index.values());
    entries.sort((a, b) => a.accessCount - b.accessCount);
    return limit ? entries.slice(0, limit) : entries;
  }

  private evictLRU(): void {
    const entries = this.getLRUEntries(1);
    if (entries.length > 0) {
      this.delete(entries[0].contentHash);
      this.stats.evictions++;
      this.dirty = true;
    }
  }

  private cleanupExpired(): void {
    if (this.options.ttl <= 0) return;
    const now = Date.now();
    let cleaned = 0;
    
    for (const [hash, entry] of this.index.entries()) {
      if (entry.ttl && entry.ttl > 0 && now - entry.timestamp > entry.ttl) {
        this.delete(hash);
        cleaned++;
      }
    }
    
    if (cleaned > 0) {
      console.log(`[Cache] Cleaned up ${cleaned} expired entries`);
    }
  }

  private updateStats(): void {
    this.stats.totalEntries = this.index.size;
    let totalSize = 0;
    for (const entry of this.index.values()) {
      totalSize += entry.fileSize;
    }
    this.stats.totalSize = totalSize;
  }

  private updateHitRate(): void {
    const total = this.stats.hits + this.stats.misses;
    this.stats.hitRate = total > 0 ? this.stats.hits / total : 0;
    this.dirty = true;
  }

  private formatBytes(bytes: number): string {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  }

  /**
   * Pre-warm cache for a file
   */
  async prewarm(filePath: string, content: string, validateFn: () => Promise<ValidationResult>): Promise<void> {
    if (!this.has(filePath, content)) {
      const result = await validateFn();
      this.set(filePath, content, result);
    }
  }

  /**
   * Warm cache from memory timeline (use previously validated results)
   */
  warmFromMemory(memoryManager: any): number {
    const timeline = memoryManager.getTimeline ? memoryManager.getTimeline() : [];
    let warmed = 0;
    
    for (const entry of timeline) {
      if (entry.fileHash && entry.originalContent && entry.validationResult) {
        if (!this.index.has(entry.fileHash)) {
          this.set(
            entry.filePath,
            entry.originalContent,
            entry.validationResult,
            { language: 'unknown', ttl: this.options.ttl }
          );
          warmed++;
        }
      }
    }
    
    return warmed;
  }
}

export default ValidationCache;
