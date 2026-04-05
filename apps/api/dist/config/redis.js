"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.connectRedis = connectRedis;
exports.getRedisClient = getRedisClient;
exports.closeRedis = closeRedis;
const redis_1 = require("redis");
const index_1 = require("./index");
const logger_1 = require("./logger");
let redisClient;
async function connectRedis() {
    try {
        // Check if using Redis Cloud URL or Upstash Redis URL
        if (process.env.REDIS_URL) {
            redisClient = (0, redis_1.createClient)({
                url: process.env.REDIS_URL,
                socket: {
                    connectTimeout: Number(process.env.REDIS_CONNECT_TIMEOUT_MS) || 2000,
                    reconnectStrategy: (retries) => {
                        const maxRetries = Number(process.env.REDIS_MAX_RETRIES) || 3;
                        if (retries >= maxRetries) {
                            return false;
                        }
                        return Math.min(retries * 300, 1000);
                    }
                }
            });
        }
        else {
            // Use traditional Redis configuration
            redisClient = (0, redis_1.createClient)({
                socket: {
                    host: index_1.config.redis.host,
                    port: index_1.config.redis.port,
                    connectTimeout: Number(process.env.REDIS_CONNECT_TIMEOUT_MS) || 2000,
                    reconnectStrategy: (retries) => {
                        const maxRetries = Number(process.env.REDIS_MAX_RETRIES) || 3;
                        if (retries >= maxRetries) {
                            return false;
                        }
                        return Math.min(retries * 300, 1000);
                    }
                },
                password: index_1.config.redis.password
            });
        }
        redisClient.on('error', (error) => {
            logger_1.logger.warn('Redis error:', error);
        });
        redisClient.on('connect', () => {
            logger_1.logger.info('Redis connected');
        });
        redisClient.on('reconnecting', () => {
            logger_1.logger.info('Redis reconnecting...');
        });
        await redisClient.connect();
        return redisClient;
    }
    catch (err) {
        logger_1.logger.warn('Redis unavailable - continuing without cache', err);
        try {
            await redisClient?.quit();
        }
        catch {
            // ignore
        }
        redisClient = null;
        return null;
    }
}
async function getRedisClient() {
    // Check if we have an existing client that's still connected
    if (redisClient?.isReady) {
        return redisClient;
    }
    // If client exists but is not ready, clean it up
    if (redisClient) {
        try {
            await redisClient.quit();
        }
        catch {
            // ignore
        }
        redisClient = null;
    }
    try {
        redisClient = (0, redis_1.createClient)({
            socket: {
                host: index_1.config.redis.host,
                port: index_1.config.redis.port,
                connectTimeout: Number(process.env.REDIS_CONNECT_TIMEOUT_MS) || 2000,
                reconnectStrategy: (retries) => {
                    const maxRetries = Number(process.env.REDIS_MAX_RETRIES) || 3;
                    if (retries >= maxRetries) {
                        return false;
                    }
                    return Math.min(retries * 300, 1000);
                }
            },
            password: index_1.config.redis.password
        });
        redisClient.on('error', (error) => {
            logger_1.logger.warn('Redis error:', error);
        });
        redisClient.on('connect', () => {
            logger_1.logger.info('Redis connected');
        });
        redisClient.on('reconnecting', () => {
            logger_1.logger.info('Redis reconnecting...');
        });
        await redisClient.connect();
        return redisClient;
    }
    catch (err) {
        logger_1.logger.warn('Redis unavailable - continuing without cache', err);
        try {
            await redisClient?.quit();
        }
        catch {
            // ignore
        }
        redisClient = null;
        return null;
    }
}
async function closeRedis() {
    if (redisClient) {
        try {
            await redisClient.quit();
        }
        catch {
            try {
                redisClient.disconnect();
            }
            catch {
                // ignore
            }
        }
        redisClient = null;
    }
}
//# sourceMappingURL=redis.js.map