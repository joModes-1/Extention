import { createClient, RedisClientType } from 'redis';
import { config } from './index';
import { logger } from './logger';

let redisClient: RedisClientType | null;

export async function connectRedis(): Promise<RedisClientType | null> {
  try {
    // Check if using Redis Cloud URL or Upstash Redis URL
    if (process.env.REDIS_URL) {
      redisClient = createClient({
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
    } else {
      // Use traditional Redis configuration
      redisClient = createClient({
        socket: {
          host: config.redis.host,
          port: config.redis.port,
          connectTimeout: Number(process.env.REDIS_CONNECT_TIMEOUT_MS) || 2000,
          reconnectStrategy: (retries) => {
            const maxRetries = Number(process.env.REDIS_MAX_RETRIES) || 3;
            if (retries >= maxRetries) {
              return false;
            }
            return Math.min(retries * 300, 1000);
          }
        },
        password: config.redis.password
      });
    }

    redisClient.on('error', (error) => {
      logger.warn('Redis error:', error);
    });

    redisClient.on('connect', () => {
      logger.info('Redis connected');
    });

    redisClient.on('reconnecting', () => {
      logger.info('Redis reconnecting...');
    });

    await redisClient.connect();
    return redisClient;
  } catch (err) {
    logger.warn('Redis unavailable - continuing without cache', err);
    try {
      await redisClient?.quit();
    } catch {
      // ignore
    }
    redisClient = null;
    return null;
  }
}

export async function getRedisClient(): Promise<RedisClientType | null> {
  // Check if we have an existing client that's still connected
  if (redisClient?.isReady) {
    return redisClient;
  }
  
  // If client exists but is not ready, clean it up
  if (redisClient) {
    try {
      await redisClient.quit();
    } catch {
      // ignore
    }
    redisClient = null;
  }
  
  try {
    redisClient = createClient({
      socket: {
        host: config.redis.host,
        port: config.redis.port,
        connectTimeout: Number(process.env.REDIS_CONNECT_TIMEOUT_MS) || 2000,
        reconnectStrategy: (retries) => {
          const maxRetries = Number(process.env.REDIS_MAX_RETRIES) || 3;
          if (retries >= maxRetries) {
            return false;
          }
          return Math.min(retries * 300, 1000);
        }
      },
      password: config.redis.password
    });

    redisClient.on('error', (error) => {
      logger.warn('Redis error:', error);
    });

    redisClient.on('connect', () => {
      logger.info('Redis connected');
    });

    redisClient.on('reconnecting', () => {
      logger.info('Redis reconnecting...');
    });

    await redisClient.connect();
    return redisClient;
  } catch (err) {
    logger.warn('Redis unavailable - continuing without cache', err);
    try {
      await redisClient?.quit();
    } catch {
      // ignore
    }
    redisClient = null;
    return null;
  }
}

export async function closeRedis(): Promise<void> {
  if (redisClient) {
    try {
      await redisClient.quit();
    } catch {
      try {
        redisClient.disconnect();
      } catch {
        // ignore
      }
    }
    redisClient = null;
  }
}

