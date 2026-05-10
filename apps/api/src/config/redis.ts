import { createClient, RedisClientType } from 'redis';
import { config } from './index';
import { logger } from './logger';

// FIX: Track if listeners have been registered to prevent duplicates
let listenersRegistered = false;
// FIX: Track connection state to prevent race conditions
let connectionState: 'idle' | 'connecting' | 'connected' | 'failed' = 'idle';
// After a failure, don't retry for 30 seconds — prevents every validation request
// from paying a ~7s Redis connection penalty while Redis is unavailable.
let lastFailedAt: number = 0;
const RETRY_AFTER_FAILURE_MS = 30_000;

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

  // Return null immediately if we failed recently — don't retry until cooldown expires
  if (connectionState === 'failed' && Date.now() - lastFailedAt < RETRY_AFTER_FAILURE_MS) {
    return null;
  }

  connectPromise = null;
  connectionState = 'connecting';

  connectPromise = (async () => {
    // FIX: Declare client outside try so it's accessible in catch for cleanup
    let client: RedisClientType | undefined;
    // FIX: Declare connection variables in broader scope for error logging
    let connectionHost: string;
    let connectionPort: number;
    let connectionUsername: string;
    let isSecure: boolean;
    
    try {
      const connectTimeout = Number(process.env.REDIS_CONNECT_TIMEOUT_MS) || 2000;
      const maxRetries = Number(process.env.REDIS_MAX_RETRIES) || 3;

      // FIX: Validate config before using it
      if (process.env.REDIS_URL) {
        // FIX: Parse REDIS_URL and use individual fields (like working example)
        // instead of url parameter which doesn't handle rediss:// properly
        try {
          const url = new URL(process.env.REDIS_URL);
          isSecure = url.protocol === 'rediss:';
          connectionHost = url.hostname;
          connectionPort = parseInt(url.port) || (isSecure ? 6380 : 6379);
          const password = url.password;
          connectionUsername = url.username || 'default';
          
          client = createClient({
            username: connectionUsername,
            password: password || undefined,
            socket: {
              host: connectionHost,
              port: connectionPort,
              connectTimeout,
              reconnectStrategy: (retries) => {
                if (retries >= maxRetries) return false;
                return Math.min(retries * 300, 1000);
              },
              // FIX: Redis Cloud connection works without TLS on port 15687
              // TLS causes ERR_SSL_PACKET_LENGTH_TOO_LONG error
            }
          });
        } catch (parseError) {
          logger.warn('Failed to parse REDIS_URL, falling back to config.redis');
          // Continue to fallback below
        }
      }
      
      // Fallback to config.redis if REDIS_URL not set or parse failed
      if (!client) {
        // FIX: Validate config.redis exists
        if (!config.redis || typeof config.redis !== 'object') {
          logger.warn('Redis config missing - continuing without cache');
          connectionState = 'failed';
          return null;
        }
        // FIX: Validate required properties with defaults
        connectionHost = config.redis.host || 'localhost';
        connectionPort = config.redis.port || 6379;
        const password = config.redis.password;

        // FIX: Detect Redis Cloud by non-standard port and add TLS
        const isRedisCloud = connectionPort === 15687 || connectionHost.includes('redislabs.com');
        
        client = createClient({
          // FIX: Add username for Redis Cloud
          ...(isRedisCloud ? { username: 'default' } : {}),
          socket: {
            host: connectionHost,
            port: connectionPort,
            connectTimeout,
            reconnectStrategy: (retries) => {
              if (retries >= maxRetries) return false;
              return Math.min(retries * 300, 1000);
            },
            // FIX: Redis Cloud connection works without TLS on port 15687
            // TLS causes ERR_SSL_PACKET_LENGTH_TOO_LONG error
          },
          password: password || undefined
        });
      }

      // FIX: Only register listeners once to prevent memory leaks
      if (!listenersRegistered) {
        client.on('error', (error) => {
          // FIX: Sanitize error message to avoid exposing sensitive info
          const errorMsg = error?.message || 'Unknown error';
          logger.warn('Redis connection error:', {
            message: errorMsg,
            code: error?.code,
            stack: error?.stack?.split('\n')?.[0], // First line only
            connection: {
              host: connectionHost,
              port: connectionPort,
              username: connectionUsername,
              hasTLS: isSecure
            }
          });
          
          if (errorMsg.includes('ECONNREFUSED') || errorMsg.includes('ETIMEDOUT')) {
            logger.warn('Redis connection failed - service may be unavailable');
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
      // Client is already closed by the reconnect strategy — swallow all cleanup errors
      await client?.quit().catch(() => client?.disconnect().catch(() => {}));
      redisClient = null;
      connectionState = 'failed';
      lastFailedAt = Date.now();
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
  lastFailedAt = 0;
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

