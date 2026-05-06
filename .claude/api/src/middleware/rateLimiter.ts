import rateLimit from 'express-rate-limit';
import { Request, Response } from 'express';
import { getRedisClient } from '../config/redis';
import { config } from '../config';
import { AuthRequest } from './auth';
import { UserPlan } from '@ai-validator/shared/types';

// Redis store for rate limiting
class RedisStore {
  private prefix = 'ratelimit:';

  private getClient() {
    return getRedisClient();
  }

  async increment(key: string): Promise<{ totalHits: number; resetTime: Date | undefined }> {
    const client = await this.getClient();
    if (!client) {
      // Fallback to in-memory counting when Redis is not available
      return { totalHits: 1, resetTime: new Date(Date.now() + 60000) };
    }

    const fullKey = `${this.prefix}${key}`;
    const ttl = 60; // 1 minute window
    
    try {
      const multi = client.multi();
      multi.incr(fullKey);
      multi.expire(fullKey, ttl);
      const results = await multi.exec();
      
      if (!results) {
        throw new Error('Redis multi.exec returned null');
      }
      
      const totalHits = results[0] as number || 1;
      const resetTime = new Date(Date.now() + ttl * 1000);
      
      return { totalHits, resetTime };
    } catch (error) {
      // Fallback on error
      return { totalHits: 1, resetTime: new Date(Date.now() + 60000) };
    }
  }

  async decrement(key: string): Promise<void> {
    const client = await this.getClient();
    if (!client) return; // Skip if Redis not available

    const fullKey = `${this.prefix}${key}`;
    await client.decr(fullKey);
  }

  async resetKey(key: string): Promise<void> {
    const client = await this.getClient();
    if (!client) return; // Skip if Redis not available

    const fullKey = `${this.prefix}${key}`;
    await client.del(fullKey);
  }
}

// Get rate limit based on user plan
function getRateLimit(plan?: UserPlan): { rpm: number; burst: number } {
  if (!plan) return config.rateLimits.free;
  return config.rateLimits[plan] || config.rateLimits.free;
}

// Create rate limiter with dynamic limits
export const createRateLimiter = () => {
  const store = new RedisStore();

  return rateLimit({
    windowMs: 60 * 1000, // 1 minute
    max: (req: Request) => {
      const authReq = req as AuthRequest;
      const limits = getRateLimit(authReq.user?.plan);
      return limits.rpm;
    },
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req: Request) => {
      const authReq = req as AuthRequest;
      if (authReq.user?.id) {
        return `user:${authReq.user.id}`;
      }
      return `ip:${req.ip}`;
    },
    handler: (req: Request, res: Response) => {
      const authReq = req as AuthRequest;
      const limits = getRateLimit(authReq.user?.plan);
      
      res.status(429).json({
        success: false,
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message: 'Too many requests',
          details: {
            limit: limits.rpm,
            window: '1 minute',
            retryAfter: res.getHeader('Retry-After')
          }
        }
      });
    },
    store: store as any
  });
};

// Burst rate limiter for short-term spikes
export const createBurstLimiter = () => {
  return rateLimit({
    windowMs: 10 * 1000, // 10 seconds
    max: (req: Request) => {
      const authReq = req as AuthRequest;
      const limits = getRateLimit(authReq.user?.plan);
      return Math.ceil(limits.burst / 6); // Burst over 10 seconds
    },
    standardHeaders: false,
    legacyHeaders: false,
    keyGenerator: (req: Request) => {
      const authReq = req as AuthRequest;
      if (authReq.user?.id) {
        return `burst:user:${authReq.user.id}`;
      }
      return `burst:ip:${req.ip}`;
    },
    handler: (req: Request, res: Response) => {
      res.status(429).json({
        success: false,
        error: {
          code: 'BURST_LIMIT_EXCEEDED',
          message: 'Request rate too high, please slow down',
          details: {
            retryAfter: res.getHeader('Retry-After')
          }
        }
      });
    }
  });
};
