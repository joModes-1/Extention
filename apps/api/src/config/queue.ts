import { Queue, Worker, QueueEvents } from 'bullmq';
import { config } from './index';
import { logger } from './logger';

export let validationQueue: Queue;
export let validationWorker: Worker;
export let queueEvents: QueueEvents;

let isInitialized = false;
let cleanupCallbacks: Array<() => void> = [];

interface RedisConnectionOptions {
  host: string;
  port: number;
  username?: string;
  password?: string;
  db?: number;
  tls?: Record<string, unknown>;
}

function redisUrlToConnectionOptions(redisUrl: string): RedisConnectionOptions {
  const url = new URL(redisUrl);

  const dbFromPath = url.pathname?.startsWith('/') ? url.pathname.slice(1) : url.pathname;
  const db = dbFromPath ? parseInt(dbFromPath, 10) : undefined;

  const connectionOptions: RedisConnectionOptions = {
    host: url.hostname,
    port: url.port ? parseInt(url.port, 10) : 6379,
    username: url.username || undefined,
    password: url.password || undefined,
    db: Number.isFinite(db) ? db : undefined
  };

  if (url.protocol === 'rediss:') {
    connectionOptions.tls = {};
  }

  return connectionOptions;
}

const connection = process.env.REDIS_URL
  ? redisUrlToConnectionOptions(process.env.REDIS_URL)
  : {
      host: config.redis.host,
      port: config.redis.port,
      password: config.redis.password,
      db: config.redis.db
    };

export async function initializeQueue(): Promise<void> {
  if (isInitialized) {
    logger.warn('Queue already initialized, skipping');
    return;
  }

  try {
    const maxRetriesPerRequest = Number(process.env.REDIS_MAX_RETRIES_PER_REQUEST) || 1;
    const connectTimeout = Number(process.env.REDIS_CONNECT_TIMEOUT_MS) || 2000;

    // Initialize validation queue
    validationQueue = new Queue('validation', {
      connection: {
        ...(connection as any),
        maxRetriesPerRequest,
        connectTimeout
      },
      defaultJobOptions: {
        removeOnComplete: 100,
        removeOnFail: 1000,
        attempts: config.queue.retryAttempts,
        backoff: {
          type: 'exponential',
          delay: 2000
        }
      }
    });

    // Initialize queue events for monitoring
    queueEvents = new QueueEvents('validation', {
      connection: {
        ...(connection as any),
        maxRetriesPerRequest,
        connectTimeout
      }
    });

    const onCompleted = ({ jobId, returnvalue }: { jobId: string; returnvalue: unknown }) => {
      logger.info(`Job ${jobId} completed`);
    };
    const onFailed = ({ jobId, failedReason }: { jobId: string; failedReason: string }) => {
      logger.error(`Job ${jobId} failed: ${failedReason}`);
    };
    const onProgress = ({ jobId, data }: { jobId: string; data: unknown }) => {
      logger.debug(`Job ${jobId} progress:`, data);
    };

    queueEvents.on('completed', onCompleted);
    queueEvents.on('failed', onFailed);
    queueEvents.on('progress', onProgress);
    
    // Store cleanup callbacks
    cleanupCallbacks.push(() => {
      queueEvents.off('completed', onCompleted);
      queueEvents.off('failed', onFailed);
      queueEvents.off('progress', onProgress);
    });

    logger.info('Queue system initialized');
    isInitialized = true;
  } catch (error) {
    logger.error('Failed to initialize queue:', error);
    throw error;
  }
}

export async function closeQueue(): Promise<void> {
  // Clean up event listeners
  cleanupCallbacks.forEach(cb => cb());
  cleanupCallbacks = [];
  
  if (validationQueue) {
    await validationQueue.close();
  }
  if (queueEvents) {
    await queueEvents.close();
  }
  isInitialized = false;
  logger.info('Queue system closed');
}

export async function getQueueStatus(): Promise<{ waiting: number; active: number; completed: number; failed: number }> {
  if (!validationQueue || !isInitialized) {
    throw new Error('Queue not initialized');
  }

  const [waiting, active, completed, failed] = await Promise.all([
    validationQueue.getWaitingCount(),
    validationQueue.getActiveCount(),
    validationQueue.getCompletedCount(),
    validationQueue.getFailedCount()
  ]);

  return {
    waiting,
    active,
    completed,
    failed
  };
}
