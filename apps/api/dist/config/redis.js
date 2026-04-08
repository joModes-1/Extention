"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.connectRedis = connectRedis;
exports.getRedisClient = getRedisClient;
exports.closeRedis = closeRedis;
const redis_1 = require("redis");
const index_1 = require("./index");
const logger_1 = require("./logger");
let redisClient = null;
let connectPromise = null;
async function connectRedis() {
    if (redisClient?.isReady) {
        return redisClient;
    }
    if (connectPromise) {
        return connectPromise;
    }
    connectPromise = (async () => {
        try {
            const connectTimeout = Number(process.env.REDIS_CONNECT_TIMEOUT_MS) || 2000;
            const maxRetries = Number(process.env.REDIS_MAX_RETRIES) || 3;
            const client = process.env.REDIS_URL
                ? (0, redis_1.createClient)({
                    url: process.env.REDIS_URL,
                    socket: {
                        connectTimeout,
                        reconnectStrategy: (retries) => {
                            if (retries >= maxRetries)
                                return false;
                            return Math.min(retries * 300, 1000);
                        }
                    }
                })
                : (0, redis_1.createClient)({
                    socket: {
                        host: index_1.config.redis.host,
                        port: index_1.config.redis.port,
                        connectTimeout,
                        reconnectStrategy: (retries) => {
                            if (retries >= maxRetries)
                                return false;
                            return Math.min(retries * 300, 1000);
                        }
                    },
                    password: index_1.config.redis.password
                });
            client.on('error', (error) => {
                logger_1.logger.warn('Redis error:', error);
            });
            client.on('connect', () => {
                logger_1.logger.info('Redis connected');
            });
            client.on('reconnecting', () => {
                logger_1.logger.info('Redis reconnecting...');
            });
            await client.connect();
            redisClient = client;
            return redisClient;
        }
        catch (err) {
            logger_1.logger.warn('Redis unavailable - continuing without cache', err);
            try {
                await redisClient?.quit();
            }
            catch {
                try {
                    redisClient?.disconnect();
                }
                catch {
                    // ignore
                }
            }
            redisClient = null;
            return null;
        }
        finally {
            connectPromise = null;
        }
    })();
    return connectPromise;
}
async function getRedisClient() {
    return connectRedis();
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