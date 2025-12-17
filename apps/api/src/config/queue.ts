import { Queue, Worker, QueueEvents } from 'bullmq';
import { config } from './index';
import { logger } from './logger';

export let validationQueue: Queue;
export let validationWorker: Worker;
export let queueEvents: QueueEvents;

const connection = {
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
