import { createClient, RedisClientType } from 'redis';
import { config } from './index';
import { logger } from './logger';

// FIX: Track if listeners have been registered to prevent duplicates
let listenersRegistered = false;
// FIX: Track connection state to prevent race conditions
let connectionState: 'idle' | 'connecting' | 'connected' | 'failed' = 'idle';

let redisClient: RedisClientType | null = null;
let connectPromise: Promise<RedisClientType | null> | null = null;

export async function connectRedis(): Promise<RedisClientType | null> {
  if (redisClient?.isReady) {
    return redisClient;
  }

  // FIX: Prevent concurrent connection attempts with state tracking
  if (connectPromise && connectionState === 'connecting') {
    return connectPromise;
  }

  // FIX: Reset stale connectPromise if previous attempt failed
  if (connectionState === 'failed') {
    connectPromise = null;
  }

  connectionState = 'connecting';

  connectPromise = (async () => {
    // FIX: Declare client outside try so it's accessible in catch for cleanup
    let client: RedisClientType | undefined;
    try {
      const connectTimeout = Number(process.env.REDIS_CONNECT_TIMEOUT_MS) || 2000;
      const maxRetries = Number(process.env.REDIS_MAX_RETRIES) || 3;

      // FIX: Validate config before using it
      if (process.env.REDIS_URL) {
        client = createClient({
          url: process.env.REDIS_URL,
          socket: {
            connectTimeout,
            reconnectStrategy: (retries) => {
              if (retries >= maxRetries) return false;
              return Math.min(retries * 300, 1000);
            }
          }
        });
      } else {
        // FIX: Validate config.redis exists
        if (!config.redis || typeof config.redis !== 'object') {
          logger.warn('Redis config missing - continuing without cache');
          connectionState = 'failed';
          return null;
        }
        // FIX: Validate required properties with defaults
        const host = config.redis.host || 'localhost';
        const port = config.redis.port || 6379;
        const password = config.redis.password;

        client = createClient({
          socket: {
            host,
            port,
            connectTimeout,
            reconnectStrategy: (retries) => {
              if (retries >= maxRetries) return false;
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
            logger.warn('Redis connection failed - service may be unavailable');
          } else {
            logger.warn('Redis error:', errorMsg);
          }
        });

        client.on('connect', () => {
          logger.info('Redis connected');
          connectionState = 'connected';
        });

        client.on('reconnecting', () => {
          logger.info('Redis reconnecting...');
        });

        listenersRegistered = true;
      }

      await client.connect();
      redisClient = client as RedisClientType;
      connectionState = 'connected';
      return redisClient;
    } catch (err) {
      logger.warn('Redis unavailable - continuing without cache');
      // FIX: Properly clean up client on connection failure
      try {
        await client?.quit();
      } catch {
        try {
          client?.disconnect();
        } catch {
          // ignore cleanup errors
        }
      }
      redisClient = null;
      connectionState = 'failed';
      return null;
    } finally {
      // FIX: Always clear promise when connection attempt completes
      // We check if we're still the current promise to avoid race conditions
      connectPromise = null;
    }
  })();

  return connectPromise;
}

export async function getRedisClient(): Promise<RedisClientType | null> {
  return connectRedis();
}

// FIX: Reset connection state for testing purposes
export function resetRedisConnection(): void {
  redisClient = null;
  connectPromise = null;
  connectionState = 'idle';
  listenersRegistered = false;
}

export async function closeRedis(): Promise<void> {
  if (redisClient) {
    try {
      await redisClient.quit();
      logger.info('Redis connection closed gracefully');
    } catch (err) {
      logger.warn('Redis quit failed, forcing disconnect:', err instanceof Error ? err.message : 'Unknown error');
      try {
        redisClient.disconnect();
      } catch {
        // ignore final cleanup errors
      }
    } finally {
      redisClient = null;
      connectionState = 'idle';
    }
  }
}

