"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createBurstLimiter = exports.createRateLimiter = void 0;
const express_rate_limit_1 = __importDefault(require("express-rate-limit"));
const config_1 = require("../config");
// Get rate limit based on user plan
function getRateLimit(plan) {
    if (!plan)
        return config_1.config.rateLimits.free;
    return config_1.config.rateLimits[plan] || config_1.config.rateLimits.free;
}
// Create rate limiter with dynamic limits
const createRateLimiter = () => {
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
        }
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