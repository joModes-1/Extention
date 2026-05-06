"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ValidationCache = void 0;
const crypto_1 = __importDefault(require("crypto"));
// Simple in-memory cache (use Redis in production)
const memoryCache = new Map();
let lastCleanupTime = Date.now();
const CLEANUP_INTERVAL_MS = 60000; // Cleanup expired entries every minute
class ValidationCache {
    static DEFAULT_TTL = 3600 * 1000; // 1 hour
    static MAX_CACHE_SIZE = 1000;
    static CLEANUP_INTERVAL_MS = 60000;
    // Bump this when validator rules change to invalidate stale cached results
    static CACHE_VERSION = 'v1';
    /**
     * Generate cache key from content, model, preferences, and userPlan.
     * Including userPlan prevents a free-tier cached result being served to a pro
     * user (or vice versa) when the validators produce plan-specific output.
     */
    static generateKey(content, model, preferences, userPlan) {
        const prefsHash = preferences ? JSON.stringify(preferences) : '';
        const planSegment = userPlan || 'free';
        const hash = crypto_1.default.createHash('sha256')
            .update(`${this.CACHE_VERSION}:${planSegment}:${model}:${prefsHash}:${content}`)
            .digest('hex');
        return `validation:${hash.substring(0, 32)}`;
    }
    /**
     * Get cached value
     */
    static async get(key) {
        // Periodic cleanup of expired entries to prevent memory leak
        this._cleanupExpiredIfNeeded();
        // Check memory cache
        const memEntry = memoryCache.get(key);
        if (memEntry && Date.now() < memEntry.expiry) {
            return memEntry.value;
        }
        // Clean up expired
        if (memEntry) {
            memoryCache.delete(key);
        }
        return null;
    }
    /**
     * Periodic cleanup of expired entries to prevent memory leak
     * Fix #38: Expired entries only cleaned up on access - add periodic cleanup
     */
    static _cleanupExpiredIfNeeded() {
        const now = Date.now();
        if (now - lastCleanupTime < this.CLEANUP_INTERVAL_MS) {
            return; // Not time for cleanup yet
        }
        lastCleanupTime = now;
        const keysToDelete = [];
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
    static async set(key, value, ttl) {
        // Fix #35-37: Handle race conditions and improve eviction policy
        // Clean up expired entries first before evicting live ones
        this._cleanupExpiredIfNeeded();
        // Clean up if cache too large - but evict oldest entries properly
        // Fix #36: Handle empty cache edge case at capacity check
        while (memoryCache.size >= this.MAX_CACHE_SIZE && memoryCache.size > 0) {
            const firstKey = memoryCache.keys().next().value;
            if (firstKey === undefined)
                break; // Safety check for empty cache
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
    static async delete(key) {
        memoryCache.delete(key);
    }
    /**
     * Clear all cache
     */
    static async clear() {
        memoryCache.clear();
    }
    /**
     * Get cache stats
     */
    static getStats() {
        return { size: memoryCache.size };
    }
}
exports.ValidationCache = ValidationCache;
//# sourceMappingURL=ValidationCache.js.map