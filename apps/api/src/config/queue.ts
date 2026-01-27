import { Queue, Worker, QueueEvents } from 'bullmq';
import { config } from './index';
import { logger } from './logger';

export let validationQueue: Queue;
export let validationWorker: Worker;
export let queueEvents: QueueEvents;

function redisUrlToConnectionOptions(redisUrl: string) {
  const url = new URL(redisUrl);

  const dbFromPath = url.pathname?.startsWith('/') ? url.pathname.slice(1) : url.pathname;
  const db = dbFromPath ? parseInt(dbFromPath, 10) : undefined;

  const connectionOptions: any = {
    host: url.hostname,
    port: url.port ? parseInt(url.port, 10) : 6379,
    username: url.username || undefined,
    password: url.password || undefined,
    db: Number.isFinite(db as any) ? db : undefined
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
  try {
    // Initialize validation queue
    validationQueue = new Queue('validation', {
      connection,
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
    queueEvents = new QueueEvents('validation', { connection });

    queueEvents.on('completed', ({ jobId, returnvalue }) => {
      logger.info(`Job ${jobId} completed`);
    });

    queueEvents.on('failed', ({ jobId, failedReason }) => {
      logger.error(`Job ${jobId} failed: ${failedReason}`);
    });

    queueEvents.on('progress', ({ jobId, data }) => {
      logger.debug(`Job ${jobId} progress:`, data);
    });

    logger.info('Queue system initialized');
  } catch (error) {
    logger.error('Failed to initialize queue:', error);
    throw error;
  }
}

export async function getQueueStatus() {
  if (!validationQueue) {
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
