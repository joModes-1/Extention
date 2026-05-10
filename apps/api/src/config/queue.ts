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
    const connectTimeout = Number(process.env.REDIS_CONNECT_TIMEOUT_MS) || 5000;

    // Retry forever with capped exponential backoff.
    // Returning null would permanently close the connection — never do that.
    const retryStrategy = (times: number) => Math.min(times * 1000, 30_000);

    const baseConnection = {
      ...(connection as any),
      maxRetriesPerRequest: null,   // required by BullMQ — don't reject pending cmds
      enableReadyCheck: false,      // don't stall on LOADING; accept connection as soon as TCP is up
      connectTimeout,
      retryStrategy,
      family: 4                     // force IPv4 — Redis Cloud does not listen on IPv6
    };

    // Initialize validation queue
    validationQueue = new Queue('validation', {
      connection: baseConnection,
      defaultJobOptions: {
        // Keep only a small number of finished jobs to avoid Redis growth
        removeOnComplete: { count: 10 },
        removeOnFail: { count: 10 },
        attempts: config.queue.retryAttempts,
        backoff: {
          type: 'exponential',
          delay: 2000
        }
      }
    });

    // Initialize queue events for monitoring
    queueEvents = new QueueEvents('validation', {
      connection: { ...baseConnection }
    });

    const onCompleted = ({ jobId }: { jobId: string; returnvalue: unknown }) => {
      // NOTE: Do NOT remove the job here.
      // waitUntilFinished() in the route handler subscribes to this same 'completed'
      // event and then calls validationQueue.getJob() to read returnvalue as a fallback.
      // Removing the job here creates a race where the job record is gone before the
      // route handler can retrieve it — causing false "queue busy" 503 errors.
      // Cleanup is handled automatically by removeOnComplete: { count: 10 }.
      logger.info(`[Queue] Job ${jobId} completed successfully`);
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
    queueEvents.on('error', (err) => logger.error('[QueueEvents] Redis error:', err));

    validationQueue.on('error', (err) => logger.error('[Queue] Redis error:', err));

    // Store cleanup callbacks
    cleanupCallbacks.push(() => {
      queueEvents.off('completed', onCompleted);
      queueEvents.off('failed', onFailed);
      queueEvents.off('progress', onProgress);
    });

    // Startup cleanup: remove old/waiting jobs that could be orphaned from prior runs
    try {
      const CLEANUP_AGE_MS = Number(process.env.QUEUE_CLEANUP_AGE_MS) || 7 * 24 * 3600 * 1000;
      // Fetch a bounded number of jobs to avoid blocking startup
      const completedJobs = await validationQueue.getJobs(['completed'], 0, 1000);
      for (const job of completedJobs) {
        if (Date.now() - (job.timestamp || 0) > CLEANUP_AGE_MS) {
          if (job.id) await validationQueue.remove(job.id);
        }
      }

      const waitingJobs = await validationQueue.getJobs(['waiting', 'delayed'], 0, 1000);
      for (const job of waitingJobs) {
        if (Date.now() - (job.timestamp || 0) > CLEANUP_AGE_MS) {
          if (job.id) await validationQueue.remove(job.id);
        }
      }

      logger.info('[Queue] Startup cleanup completed');
    } catch (err: any) {
      logger.error('[Queue] Startup cleanup failed:', err);
    }

    // Initialize worker to process validation jobs
    // No execution timeout — let AI validators (Claude, etc.) run to completion
    // regardless of how long they take. The worker slot stays occupied until done.
    validationWorker = new Worker('validation', async (job) => {
      const data = job.data as Record<string, any>;
      logger.info(`[Worker] Processing job ${job.id}`, { userId: data.userId });

      await job.updateProgress(10);

      // Lazy import avoids circular dependency issues at module load time
      const { orchestrateValidation } = await import('../orchestrator');

      const result = await orchestrateValidation({
        content: data.content,
        fileName: data.fileName,
        language: data.language,
        preferences: data.preferences,
        mode: 'sync',
        validatorType: data.validatorType,
        userId: data.userId ?? 'anonymous',
        userPlan: data.userPlan
      });

      await job.updateProgress(100);
      return result;
    }, {
      connection: { ...baseConnection },
      concurrency: config.queue.concurrency || 5
    });

    validationWorker.on('error', (err) => logger.error('[Worker] Redis error:', err));

    validationWorker.on('completed', (job) => {
      logger.info(`[Worker] Job ${job.id} completed`);
    });

    validationWorker.on('failed', async (job, err) => {
      logger.error(`[Worker] Job ${job?.id} failed: ${err.message}`);

      if (!job) return;

      const maxAttempts = job.opts?.attempts ?? config.queue.retryAttempts ?? 3;
      const allRetriesExhausted = job.attemptsMade >= maxAttempts;

      // Only refund after all retries are exhausted — not on intermediate failures
      // that will be retried, to avoid giving the user free retries.
      if (allRetriesExhausted) {
        const { creditsDeducted, userId } = job.data as { creditsDeducted?: number; userId?: string };
        if (creditsDeducted && creditsDeducted > 0 && userId) {
          try {
            const { CreditService } = await import('../services/CreditService');
            await CreditService.addCredits(userId, creditsDeducted);
            logger.info(`[Worker] Refunded ${creditsDeducted} credits to ${userId} after exhausting retries`);
          } catch (refundErr) {
            logger.error(`[Worker] Failed to refund credits to ${userId}:`, refundErr);
          }
        }
      }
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

  if (validationWorker) {
    await validationWorker.close();
  }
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
