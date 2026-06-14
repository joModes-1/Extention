import crypto from 'crypto';

// Simple in-memory cache (use Redis in production)
const memoryCache = new Map<string, { value: any; expiry: number }>();
let lastCleanupTime = Date.now();
const CLEANUP_INTERVAL_MS = 60000; // Cleanup expired entries every minute

export class ValidationCache {
  private static readonly DEFAULT_TTL = 3600 * 1000; // 1 hour
  private static readonly MAX_CACHE_SIZE = 1000;
  private static readonly CLEANUP_INTERVAL_MS = 60000;

  // L-15: CACHE_VERSION read from env so operators can force a cache bust after
  // deploying changed validators without editing code.
  // Set CACHE_VERSION=v2 in the deployment environment to invalidate all cached results.
  private static readonly CACHE_VERSION = process.env.CACHE_VERSION || 'v1';

  /**
   * Generate cache key from content, model, preferences, and userPlan.
   * Including userPlan prevents a free-tier cached result being served to a pro
   * user (or vice versa) when the validators produce plan-specific output.
   */
  static generateKey(content: string, model: string, preferences?: any, userPlan?: string): string {
    const prefsHash = preferences ? JSON.stringify(preferences) : '';
    const planSegment = userPlan || 'free';
    const hash = crypto.createHash('sha256')
      .update(`${this.CACHE_VERSION}:${planSegment}:${model}:${prefsHash}:${content}`)
      .digest('hex');
    return `validation:${hash.substring(0, 32)}`;
  }

  /**
   * Get cached value
   */
  static async get(key: string): Promise<any | null> {
    this._cleanupExpiredIfNeeded();

    const memEntry = memoryCache.get(key);
    if (!memEntry) return null;

    if (Date.now() >= memEntry.expiry) {
      memoryCache.delete(key);
      return null;
    }

    // LRU: move entry to the end of the Map so it is the last to be evicted (DI-P1-07).
    // Map preserves insertion order; deleting + re-inserting moves it to the tail.
    memoryCache.delete(key);
    memoryCache.set(key, memEntry);

    return memEntry.value;
  }
  
  /**
   * Periodic cleanup of expired entries to prevent memory leak
   * Fix #38: Expired entries only cleaned up on access - add periodic cleanup
   */
  private static _cleanupExpiredIfNeeded(): void {
    const now = Date.now();
    if (now - lastCleanupTime < this.CLEANUP_INTERVAL_MS) {
      return; // Not time for cleanup yet
    }
    lastCleanupTime = now;
    
    const keysToDelete: string[] = [];
    for (const [key, entry] of memoryCache.entries()) {
      if (now >= entry.expiry) {
        keysToDelete.push(key);
      }
    }
    for (const key of keysToDelete) {
      memoryCache.delete(key);
    }
  }

  /**
   * Set cache value
   */
  static async set(key: string, value: any, ttl?: number): Promise<void> {
    // Fix #35-37: Handle race conditions and improve eviction policy
    // Clean up expired entries first before evicting live ones
    this._cleanupExpiredIfNeeded();
    
    // Clean up if cache too large - but evict oldest entries properly
    // Fix #36: Handle empty cache edge case at capacity check
    while (memoryCache.size >= this.MAX_CACHE_SIZE && memoryCache.size > 0) {
      const firstKey = memoryCache.keys().next().value;
      if (firstKey === undefined) break; // Safety check for empty cache
      memoryCache.delete(firstKey);
    }

    memoryCache.set(key, {
      value,
      expiry: Date.now() + (ttl || this.DEFAULT_TTL)
    });
  }

  /**
   * Delete cache entry
   */
  static async delete(key: string): Promise<void> {
    memoryCache.delete(key);
  }

  /**
   * Clear all cache
   */
  static async clear(): Promise<void> {
    memoryCache.clear();
  }

  /**
   * Get cache stats
   */
  static getStats(): { size: number } {
    return { size: memoryCache.size };
  }
}
