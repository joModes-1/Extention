import { createClient, RedisClientType } from 'redis';
import { config } from './index';
import { logger } from './logger';

let redisClient: RedisClientType;

export async function connectRedis(): Promise<void> {
  try {
    // Check if using Upstash Redis URL
    if (process.env.REDIS_URL && process.env.REDIS_TOKEN) {
      redisClient = createClient({
        url: process.env.REDIS_URL,
        password: process.env.REDIS_TOKEN
      });
    } else {
      // Use traditional Redis configuration
      redisClient = createClient({
        socket: {
          host: config.redis.host,
          port: config.redis.port,
          connectTimeout: 5000, // 5 second timeout
          reconnectStrategy: (retries) => {
            if (retries > 3) {
              logger.warn('Redis reconnection failed after 3 attempts, giving up');
              return false; // Stop reconnecting
            }
            return Math.min(retries * 100, 3000); // Exponential backoff, max 3s
          }
        },
        password: config.redis.password,
        database: config.redis.db
      });
    }

    redisClient.on('error', (error) => {
      logger.error('Redis error:', error);
    });

    redisClient.on('connect', () => {
      logger.info('Redis connected');
    });

    redisClient.on('reconnecting', () => {
      logger.info('Redis reconnecting...');
    });

    await redisClient.connect();
  } catch (error) {
    logger.error('Failed to connect to Redis:', error);
    throw error;
  }
}

export function getRedisClient(): RedisClientType | null {
  if (!redisClient) {
    logger.warn('Redis client not initialized, returning null');
    return null;
  }
  return redisClient;
}

export { redisClient };

export async function closeRedis(): Promise<void> {
  if (redisClient) {
    await redisClient.disconnect();
  }
}
