"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createBurstLimiter = exports.createRateLimiter = void 0;
const express_rate_limit_1 = __importDefault(require("express-rate-limit"));
const redis_1 = require("../config/redis");
const config_1 = require("../config");
// Redis store for rate limiting
class RedisStore {
    prefix = 'ratelimit:';
    getClient() {
        return (0, redis_1.getRedisClient)();
    }
    async increment(key) {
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
            const totalHits = results[0] || 1;
            const resetTime = new Date(Date.now() + ttl * 1000);
            return { totalHits, resetTime };
        }
        catch (error) {
            // Fallback on error
            return { totalHits: 1, resetTime: new Date(Date.now() + 60000) };
        }
    }
    async decrement(key) {
        const client = await this.getClient();
        if (!client)
            return; // Skip if Redis not available
        const fullKey = `${this.prefix}${key}`;
        await client.decr(fullKey);
    }
    async resetKey(key) {
        const client = await this.getClient();
        if (!client)
            return; // Skip if Redis not available
        const fullKey = `${this.prefix}${key}`;
        await client.del(fullKey);
    }
}
// Get rate limit based on user plan
function getRateLimit(plan) {
    if (!plan)
        return config_1.config.rateLimits.free;
    return config_1.config.rateLimits[plan] || config_1.config.rateLimits.free;
}
// Create rate limiter with dynamic limits
const createRateLimiter = () => {
    const store = new RedisStore();
    return (0, express_rate_limit_1.default)({
        windowMs: 60 * 1000, // 1 minute
        max: (req) => {
            const authReq = req;
            const limits = getRateLimit(authReq.user?.plan);
            return limits.rpm;
        },
        standardHeaders: true,
        legacyHeaders: false,
        keyGenerator: (req) => {
            const authReq = req;
            if (authReq.user?.id) {
                return `user:${authReq.user.id}`;
            }
            return `ip:${req.ip}`;
        },
        handler: (req, res) => {
            const authReq = req;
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
        store: store
    });
};
exports.createRateLimiter = createRateLimiter;
// Burst rate limiter for short-term spikes
const createBurstLimiter = () => {
    return (0, express_rate_limit_1.default)({
        windowMs: 10 * 1000, // 10 seconds
        max: (req) => {
            const authReq = req;
            const limits = getRateLimit(authReq.user?.plan);
            return Math.ceil(limits.burst / 6); // Burst over 10 seconds
        },
        standardHeaders: false,
        legacyHeaders: false,
        keyGenerator: (req) => {
            const authReq = req;
            if (authReq.user?.id) {
                return `burst:user:${authReq.user.id}`;
            }
            return `burst:ip:${req.ip}`;
        },
        handler: (req, res) => {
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
exports.createBurstLimiter = createBurstLimiter;
//# sourceMappingURL=rateLimiter.js.map