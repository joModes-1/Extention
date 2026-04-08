import { createClient, RedisClientType } from 'redis';
import { config } from './index';
import { logger } from './logger';

let redisClient: RedisClientType | null = null;
let connectPromise: Promise<RedisClientType | null> | null = null;

export async function connectRedis(): Promise<RedisClientType | null> {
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
        ? createClient({
            url: process.env.REDIS_URL,
            socket: {
              connectTimeout,
              reconnectStrategy: (retries) => {
                if (retries >= maxRetries) return false;
                return Math.min(retries * 300, 1000);
              }
            }
          })
        : createClient({
            socket: {
              host: config.redis.host,
              port: config.redis.port,
              connectTimeout,
              reconnectStrategy: (retries) => {
                if (retries >= maxRetries) return false;
                return Math.min(retries * 300, 1000);
              }
            },
            password: config.redis.password
          });

      client.on('error', (error) => {
        logger.warn('Redis error:', error);
      });

      client.on('connect', () => {
        logger.info('Redis connected');
      });

      client.on('reconnecting', () => {
        logger.info('Redis reconnecting...');
      });

      await client.connect();
      redisClient = client as RedisClientType;
      return redisClient;
    } catch (err) {
      logger.warn('Redis unavailable - continuing without cache', err);
      try {
        await redisClient?.quit();
      } catch {
        try {
          redisClient?.disconnect();
        } catch {
          // ignore
        }
      }
      redisClient = null;
      return null;
    } finally {
      connectPromise = null;
    }
  })();

  return connectPromise;
}

export async function getRedisClient(): Promise<RedisClientType | null> {
  return connectRedis();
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

