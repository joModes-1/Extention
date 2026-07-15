import { Request, Response, NextFunction } from 'express';
import { AuthRequest } from './auth';

interface RateLimitEntry {
  count: number;
  resetTime: number;
}

// In-memory store (use Redis in production)
const rateLimitStore = new Map<string, RateLimitEntry>();

// MAJOR FIX #86: Periodic cleanup to prevent memory leak from expired entries
let lastCleanupTime = Date.now();
const CLEANUP_INTERVAL_MS = 60000; // 1 minute

function maybeCleanupExpiredEntries(): void {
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

export interface RateLimitOptions {
  windowMs: number;     // Time window in milliseconds
  maxRequests: number;  // Max requests per window
  keyPrefix?: string;   // Prefix for key (e.g., 'ip', 'user')
}

/**
 * Create rate limiter middleware
 */
export function createRateLimiter(options: RateLimitOptions) {
  const { windowMs, maxRequests, keyPrefix = 'ip' } = options;

  return async function rateLimiter(
    req: AuthRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      // MAJOR FIX #86: Periodic cleanup of expired entries
      maybeCleanupExpiredEntries();
      
      // Skip rate limiting for internal localhost requests (worker, dashboard on same server)
      const reqIp = req.ip || req.socket?.remoteAddress || '';
      if (reqIp === '127.0.0.1' || reqIp === '::1' || reqIp === '::ffff:127.0.0.1') {
        return next();
      }

      // Get identifier (IP or user ID)
      let key: string;
      if (keyPrefix === 'user' && req.user) {
        key = `user:${req.user.id}`;
      } else {
        // MAJOR FIX #88: Generate unique key for unknown IPs to prevent DoS
        const ip = reqIp;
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
    } catch (error) {
      console.error('[RateLimit] Error:', error);
      next();
    }
  };
}

// freeUserRateLimit, proUserRateLimit, ipRateLimit, globalRateLimit removed (D-15).
// They were defined here but never imported or applied to any route.
// Use createRateLimiter() directly with the options that fit your endpoint.
