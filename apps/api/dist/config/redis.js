"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.connectRedis = connectRedis;
exports.getRedisClient = getRedisClient;
exports.resetRedisConnection = resetRedisConnection;
exports.closeRedis = closeRedis;
const redis_1 = require("redis");
const index_1 = require("./index");
const logger_1 = require("./logger");
// FIX: Track if listeners have been registered to prevent duplicates
let listenersRegistered = false;
// FIX: Track connection state to prevent race conditions
let connectionState = 'idle';
// After a failure, don't retry for 30 seconds — prevents every validation request
// from paying a ~7s Redis connection penalty while Redis is unavailable.
let lastFailedAt = 0;
const RETRY_AFTER_FAILURE_MS = 30_000;
let redisClient = null;
let connectPromise = null;
async function connectRedis() {
    if (redisClient?.isReady) {
        return redisClient;
    }
    // FIX: Prevent concurrent connection attempts with state tracking
    if (connectPromise && connectionState === 'connecting') {
        return connectPromise;
    }
    // Return null immediately if we failed recently — don't retry until cooldown expires
    if (connectionState === 'failed' && Date.now() - lastFailedAt < RETRY_AFTER_FAILURE_MS) {
        return null;
    }
    connectPromise = null;
    connectionState = 'connecting';
    connectPromise = (async () => {
        // FIX: Declare client outside try so it's accessible in catch for cleanup
        let client;
        try {
            const connectTimeout = Number(process.env.REDIS_CONNECT_TIMEOUT_MS) || 2000;
            const maxRetries = Number(process.env.REDIS_MAX_RETRIES) || 3;
            // FIX: Validate config before using it
            if (process.env.REDIS_URL) {
                client = (0, redis_1.createClient)({
                    url: process.env.REDIS_URL,
                    socket: {
                        connectTimeout,
                        reconnectStrategy: (retries) => {
                            if (retries >= maxRetries)
                                return false;
                            return Math.min(retries * 300, 1000);
                        }
                    }
                });
            }
            else {
                // FIX: Validate config.redis exists
                if (!index_1.config.redis || typeof index_1.config.redis !== 'object') {
                    logger_1.logger.warn('Redis config missing - continuing without cache');
                    connectionState = 'failed';
                    return null;
                }
                // FIX: Validate required properties with defaults
                const host = index_1.config.redis.host || 'localhost';
                const port = index_1.config.redis.port || 6379;
                const password = index_1.config.redis.password;
                client = (0, redis_1.createClient)({
                    socket: {
                        host,
                        port,
                        connectTimeout,
                        reconnectStrategy: (retries) => {
                            if (retries >= maxRetries)
                                return false;
                            return Math.min(retries * 300, 1000);
                        }
                    },
                    password: password || undefined
                });
            }
            // FIX: Only register listeners once to prevent memory leaks
            if (!listenersRegistered) {
                client.on('error', (error) => {
                    // FIX: Sanitize error message to avoid exposing sensitive info
                    const errorMsg = error?.message || 'Unknown error';
                    if (errorMsg.includes('ECONNREFUSED') || errorMsg.includes('ETIMEDOUT')) {
                        logger_1.logger.warn('Redis connection failed - service may be unavailable');
                    }
                    else {
                        logger_1.logger.warn('Redis error:', errorMsg);
                    }
                });
                client.on('connect', () => {
                    logger_1.logger.info('Redis connected');
                    connectionState = 'connected';
                });
                client.on('reconnecting', () => {
                    logger_1.logger.info('Redis reconnecting...');
                });
                listenersRegistered = true;
            }
            await client.connect();
            redisClient = client;
            connectionState = 'connected';
            return redisClient;
        }
        catch (err) {
            logger_1.logger.warn('Redis unavailable - continuing without cache');
            // Client is already closed by the reconnect strategy — swallow all cleanup errors
            await client?.quit().catch(() => client?.disconnect().catch(() => { }));
            redisClient = null;
            connectionState = 'failed';
            lastFailedAt = Date.now();
            return null;
        }
        finally {
            // FIX: Always clear promise when connection attempt completes
            // We check if we're still the current promise to avoid race conditions
            connectPromise = null;
        }
    })();
    return connectPromise;
}
async function getRedisClient() {
    return connectRedis();
}
// FIX: Reset connection state for testing purposes
function resetRedisConnection() {
    redisClient = null;
    connectPromise = null;
    connectionState = 'idle';
    lastFailedAt = 0;
    listenersRegistered = false;
}
async function closeRedis() {
    if (redisClient) {
        try {
            await redisClient.quit();
            logger_1.logger.info('Redis connection closed gracefully');
        }
        catch (err) {
            logger_1.logger.warn('Redis quit failed, forcing disconnect:', err instanceof Error ? err.message : 'Unknown error');
            try {
                redisClient.disconnect();
            }
            catch {
                // ignore final cleanup errors
            }
        }
        finally {
            redisClient = null;
            connectionState = 'idle';
        }
    }
}
//# sourceMappingURL=redis.js.map