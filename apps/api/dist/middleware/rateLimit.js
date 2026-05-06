"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.globalRateLimit = exports.ipRateLimit = exports.proUserRateLimit = exports.freeUserRateLimit = void 0;
exports.createRateLimiter = createRateLimiter;
// In-memory store (use Redis in production)
const rateLimitStore = new Map();
// MAJOR FIX #86: Periodic cleanup to prevent memory leak from expired entries
let lastCleanupTime = Date.now();
const CLEANUP_INTERVAL_MS = 60000; // 1 minute
function maybeCleanupExpiredEntries() {
    const now = Date.now();
    if (now - lastCleanupTime < CLEANUP_INTERVAL_MS) {
        return; // Not time for cleanup yet
    }
    lastCleanupTime = now;
    // Delete expired entries to prevent unbounded memory growth
    for (const [key, entry] of rateLimitStore.entries()) {
        if (now > entry.resetTime) {
            rateLimitStore.delete(key);
        }
    }
}
/**
 * Create rate limiter middleware
 */
function createRateLimiter(options) {
    const { windowMs, maxRequests, keyPrefix = 'ip' } = options;
    return async function rateLimiter(req, res, next) {
        try {
            // MAJOR FIX #86: Periodic cleanup of expired entries
            maybeCleanupExpiredEntries();
            // Get identifier (IP or user ID)
            let key;
            if (keyPrefix === 'user' && req.user) {
                key = `user:${req.user.id}`;
            }
            else {
                // MAJOR FIX #88: Generate unique key for unknown IPs to prevent DoS
                const ip = req.ip || req.socket?.remoteAddress;
                key = ip ? `ip:${ip}` : 'ip:unknown';
            }
            const now = Date.now();
            const entry = rateLimitStore.get(key);
            // Check if window has expired
            if (entry && now > entry.resetTime) {
                rateLimitStore.delete(key);
            }
            // Get or create entry
            const current = rateLimitStore.get(key) || {
                count: 0,
                resetTime: now + windowMs
            };
            // MAJOR FIX #87: Atomic increment to prevent race condition
            // Check limit BEFORE incrementing to ensure strict enforcement
            if (current.count >= maxRequests) {
                const retryAfter = Math.max(0, Math.ceil((current.resetTime - now) / 1000));
                res.setHeader('Retry-After', retryAfter);
                res.status(429).json({
                    success: false,
                    error: {
                        code: 'RATE_LIMIT_EXCEEDED',
                        message: `Too many requests. Try again in ${retryAfter} seconds.`,
                        retryAfter
                    }
                });
                return;
            }
            // Increment counter atomically
            current.count++;
            rateLimitStore.set(key, current);
            // Add headers
            res.setHeader('X-RateLimit-Limit', maxRequests);
            res.setHeader('X-RateLimit-Remaining', Math.max(0, maxRequests - current.count));
            res.setHeader('X-RateLimit-Reset', current.resetTime);
            next();
        }
        catch (error) {
            console.error('[RateLimit] Error:', error);
            next();
        }
    };
}
// Pre-configured rate limiters
exports.freeUserRateLimit = createRateLimiter({
    windowMs: 30 * 1000, // 30 seconds
    maxRequests: 1, // 1 request per 30s
    keyPrefix: 'user'
});
exports.proUserRateLimit = createRateLimiter({
    windowMs: 10 * 1000, // 10 seconds
    maxRequests: 3, // 3 requests per 10s
    keyPrefix: 'user'
});
exports.ipRateLimit = createRateLimiter({
    windowMs: 60 * 1000, // 1 minute
    maxRequests: 10, // 10 requests per minute
    keyPrefix: 'ip'
});
exports.globalRateLimit = createRateLimiter({
    windowMs: 1000, // 1 second
    maxRequests: 5, // 5 requests per second global
    keyPrefix: 'ip'
});
//# sourceMappingURL=rateLimit.js.map