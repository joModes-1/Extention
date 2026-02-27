import 'dotenv/config';
import { Worker, Job, Queue, QueueEvents, MetricsTime } from 'bullmq';
import IORedis from 'ioredis';
import { logger } from '@ai-validator/api/config/logger';
import { config } from '@ai-validator/api/config';
import { ValidatorType, UserPlan } from '@ai-validator/shared/types';

export enum JobPriority {
  CRITICAL = 1,
  HIGH = 5,
  NORMAL = 10,
  LOW = 20
}

export interface ValidationJobData {
  content: string;
  fileName: string;
  fileType: string;
  language: string;
  userId: string;
  userPlan: UserPlan;
  preferences?: any;
  selectionRanges?: any;
  validatorType?: ValidatorType;
  priority?: JobPriority;
}

export interface QueueMetrics {
  processed: number;
  failed: number;
  avgProcessingTime: number;
  avgWaitingTime: number;
  activeJobs: number;
  waitingJobs: number;
  completedJobs: number;
  failedJobs: number;
  latency: {
    p50: number;
    p90: number;
    p95: number;
    p99: number;
  };
}

/**
 * Optimized Worker with Priority Queues and Metrics
 */
export class OptimizedValidationWorker {
  private workers: Map<string, Worker>;
  private queues: Map<string, Queue>;
  private queueEvents: Map<string, QueueEvents>;
  private connection: IORedis;
  private metrics: Map<string, QueueMetrics>;
  private concurrencyLimits: Map<string, number>;
  private userConcurrency: Map<string, number>;

  constructor() {
    const redisUrlToConnectionOptions = (redisUrl: string) => {
      const url = new URL(redisUrl);

      const dbFromPath = url.pathname?.startsWith('/') ? url.pathname.slice(1) : url.pathname;
      const db = dbFromPath ? parseInt(dbFromPath, 10) : undefined;

      const options: any = {
        host: url.hostname,
        port: url.port ? parseInt(url.port, 10) : 6379,
        username: url.username || undefined,
        password: url.password || undefined,
        db: Number.isFinite(db as any) ? db : undefined,
        maxRetriesPerRequest: null
      };

      if (url.protocol === 'rediss:') {
        options.tls = {};
      }

      return options;
    };

    // Use Redis URL if available, otherwise fall back to individual config
    this.connection = process.env.REDIS_URL
      ? new IORedis(redisUrlToConnectionOptions(process.env.REDIS_URL))
      : new IORedis({
          host: config.redis.host,
          port: config.redis.port,
          password: config.redis.password,
          db: config.redis.db,
          maxRetriesPerRequest: null
        });

    this.workers = new Map();
    this.queues = new Map();
    this.queueEvents = new Map();
    this.metrics = new Map();
    this.concurrencyLimits = new Map();
    this.userConcurrency = new Map();

    this.initializeQueues();
    this.initializeWorkers();
    this.setupMetricsCollection();
  }

  /**
   * Initialize priority queues
   */
  private initializeQueues(): void {
    const queueNames = ['critical', 'normal', 'low'];
    
    for (const queueName of queueNames) {
      const queue = new Queue(`validation-${queueName}`, {
        connection: this.connection.duplicate(),
        defaultJobOptions: {
          removeOnComplete: {
            age: 3600, // 1 hour
            count: 100
          },
          removeOnFail: {
            age: 86400, // 24 hours
            count: 500
          },
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 2000
          }
        }
      });

      const queueEvents = new QueueEvents(`validation-${queueName}`, {
        connection: this.connection.duplicate()
      });

      this.queues.set(queueName, queue);
      this.queueEvents.set(queueName, queueEvents);
      
      // Initialize metrics
      this.metrics.set(queueName, {
        processed: 0,
        failed: 0,
        avgProcessingTime: 0,
        avgWaitingTime: 0,
        activeJobs: 0,
        waitingJobs: 0,
        completedJobs: 0,
        failedJobs: 0,
        latency: {
          p50: 0,
          p90: 0,
          p95: 0,
          p99: 0
        }
      });
    }

    // Set concurrency limits per queue
    this.concurrencyLimits.set('critical', 10);
    this.concurrencyLimits.set('normal', 5);
    this.concurrencyLimits.set('low', 2);
  }

  /**
   * Initialize workers for each priority queue
   */
  private initializeWorkers(): void {
    for (const [queueName, concurrency] of this.concurrencyLimits) {
      const worker = new Worker(
        `validation-${queueName}`,
        async (job: Job<ValidationJobData>) => this.processValidationJob(job, queueName),
        {
          connection: this.connection.duplicate(),
          concurrency,
          limiter: {
            max: concurrency * 2,
            duration: 1000
          },
          metrics: {
            maxDataPoints: MetricsTime.ONE_WEEK
          }
        }
      );

      // Setup worker event handlers
      this.setupWorkerEvents(worker, queueName);
      
      this.workers.set(queueName, worker);
      
      logger.info(`Worker initialized for queue '${queueName}' with concurrency ${concurrency}`);
    }
  }

  /**
   * Process validation job with rate limiting per user
   */
  private async processValidationJob(
    job: Job<ValidationJobData>,
    queueName: string
  ): Promise<any> {
    const startTime = Date.now();
    const { userId, userPlan } = job.data;

    try {
      // Check user concurrency limit
      if (!await this.checkUserConcurrency(userId, userPlan)) {
        // Requeue the job with delay
        await job.moveToDelayed(Date.now() + 5000, job.token);
        throw new Error('User concurrency limit exceeded');
      }

      // Increment user concurrency
      this.incrementUserConcurrency(userId);

      // Report progress
      await job.updateProgress(10);

      // Import orchestration dynamically to avoid circular dependencies
      const { orchestrateValidation } = await import('@ai-validator/api/orchestrator');

      // Run validation
      const jobData = job.data as ValidationJobData;
      const result = await orchestrateValidation({
        ...jobData,
        mode: 'async'
      });

      // Update metrics
      this.updateProcessingMetrics(queueName, Date.now() - startTime, true);

      return result;
    } catch (error: any) {
      logger.error(`Job ${job.id} in queue ${queueName} failed:`, error);
      
      // Update metrics
      this.updateProcessingMetrics(queueName, Date.now() - startTime, false);
      
      // Check if we should retry
      if (job.attemptsMade < (job.opts.attempts || 3)) {
        throw error; // Will be retried
      }
      
      // Final failure - log and move to dead letter queue
      await this.moveToDeadLetterQueue(job, error);
      throw error;
    } finally {
      // Decrement user concurrency
      this.decrementUserConcurrency(userId);
    }
  }

  /**
   * Check if user can process another job
   */
  private async checkUserConcurrency(userId: string, userPlan: UserPlan): Promise<boolean> {
    const current = this.userConcurrency.get(userId) || 0;
    
    // Set limits based on plan
    const limits: Record<UserPlan, number> = {
      [UserPlan.FREE]: 1,
      [UserPlan.PRO]: 3,
      [UserPlan.TEAM]: 5,
      [UserPlan.ENTERPRISE]: 10
    };
    
    const limit = limits[userPlan] || 1;
    
    return current < limit;
  }

  /**
   * Increment user concurrency counter
   */
  private incrementUserConcurrency(userId: string): void {
    const current = this.userConcurrency.get(userId) || 0;
    this.userConcurrency.set(userId, current + 1);
  }

  /**
   * Decrement user concurrency counter
   */
  private decrementUserConcurrency(userId: string): void {
    const current = this.userConcurrency.get(userId) || 0;
    this.userConcurrency.set(userId, Math.max(0, current - 1));
  }

  /**
   * Setup worker event handlers
   */
  private setupWorkerEvents(worker: Worker, queueName: string): void {
    worker.on('completed', (job, _returnValue) => {
      logger.info(`Job ${job.id} in queue ${queueName} completed`);
      this.updateQueueMetrics(queueName, 'completed');
    });

    worker.on('failed', (job, error) => {
      logger.error(`Job ${job?.id} in queue ${queueName} failed:`, error);
      this.updateQueueMetrics(queueName, 'failed');
    });

    worker.on('progress', (job, progress) => {
      logger.debug(`Job ${job.id} progress: ${JSON.stringify(progress)}`);
    });

    worker.on('error', (error) => {
      logger.error(`Worker error in queue ${queueName}:`, error);
    });

    worker.on('stalled', (jobId) => {
      logger.warn(`Job ${jobId} stalled in queue ${queueName}`);
    });
  }

  /**
   * Setup metrics collection
   */
  private setupMetricsCollection(): void {
    // Collect metrics every 30 seconds
    setInterval(() => {
      this.collectQueueMetrics();
    }, 30000);
  }

  /**
   * Collect queue metrics
   */
  private async collectQueueMetrics(): Promise<void> {
    for (const [queueName, queue] of this.queues) {
      try {
        const counts = await queue.getJobCounts();
        const metrics = this.metrics.get(queueName)!;
        
        metrics.activeJobs = counts.active;
        metrics.waitingJobs = counts.waiting;
        metrics.completedJobs = counts.completed;
        metrics.failedJobs = counts.failed;

        // Get worker metrics
        const worker = this.workers.get(queueName);
        if (worker && (worker as any).getMetrics) {
          const workerMetrics = await (worker as any).getMetrics('completed');
          if (workerMetrics.data.length > 0) {
            // Calculate percentiles
            const durations = workerMetrics.data.map((d: any) => d.duration);
            durations.sort((a: number, b: number) => a - b);
            
            metrics.latency.p50 = this.getPercentile(durations, 50);
            metrics.latency.p90 = this.getPercentile(durations, 90);
            metrics.latency.p95 = this.getPercentile(durations, 95);
            metrics.latency.p99 = this.getPercentile(durations, 99);
          }
        }

        logger.debug(`Metrics for queue ${queueName}:`, metrics);
      } catch (error) {
        logger.error(`Error collecting metrics for queue ${queueName}:`, error);
      }
    }
  }

  /**
   * Update processing metrics
   */
  private updateProcessingMetrics(queueName: string, duration: number, success: boolean): void {
    const metrics = this.metrics.get(queueName);
    if (!metrics) {
      return;
    }

    if (success) {
      metrics.processed++;
      // Update rolling average
      metrics.avgProcessingTime = 
        (metrics.avgProcessingTime * (metrics.processed - 1) + duration) / metrics.processed;
    } else {
      metrics.failed++;
    }
  }

  /**
   * Update queue metrics
   */
  private updateQueueMetrics(queueName: string, event: 'completed' | 'failed'): void {
    const metrics = this.metrics.get(queueName);
    if (!metrics) {
      return;
    }

    if (event === 'completed') {
      metrics.completedJobs++;
    } else if (event === 'failed') {
      metrics.failedJobs++;
    }
  }

  /**
   * Get percentile from sorted array
   */
  private getPercentile(sortedArray: number[], percentile: number): number {
    const index = Math.ceil((percentile / 100) * sortedArray.length) - 1;
    return sortedArray[Math.max(0, index)] || 0;
  }

  /**
   * Move job to dead letter queue
   */
  private async moveToDeadLetterQueue(job: Job, error: Error): Promise<void> {
    const dlq = this.queues.get('dead-letter');
    if (!dlq) {
      // Create DLQ if it doesn't exist
      const deadLetterQueue = new Queue('validation-dead-letter', {
        connection: this.connection.duplicate()
      });
      this.queues.set('dead-letter', deadLetterQueue);
    }

    await this.queues.get('dead-letter')!.add('failed-job', {
      originalJob: job.data,
      jobId: job.id,
      error: error.message,
      failedAt: new Date().toISOString(),
      attempts: job.attemptsMade
    });
  }

  /**
   * Add job to queue with priority routing
   */
  public async addJob(data: ValidationJobData): Promise<string> {
    const priority = data.priority || JobPriority.NORMAL;
    let queueName = 'normal';
    
    if (priority <= JobPriority.CRITICAL) {
      queueName = 'critical';
    } else if (priority >= JobPriority.LOW) {
      queueName = 'low';
    }

    const queue = this.queues.get(queueName)!;
    const job = await queue.add('validation', data, {
      priority,
      delay: 0
    });

    logger.info(`Job ${job.id} added to queue ${queueName} with priority ${priority}`);
    return job.id!;
  }

  /**
   * Get metrics for all queues
   */
  public getMetrics(): Map<string, QueueMetrics> {
    return new Map(this.metrics);
  }

  /**
   * Get metrics for specific queue
   */
  public getQueueMetrics(queueName: string): QueueMetrics | undefined {
    return this.metrics.get(queueName);
  }

  /**
   * Pause queue processing
   */
  public async pauseQueue(queueName: string): Promise<void> {
    const worker = this.workers.get(queueName);
    if (worker) {
      await worker.pause();
      logger.info(`Queue ${queueName} paused`);
    }
  }

  /**
   * Resume queue processing
   */
  public async resumeQueue(queueName: string): Promise<void> {
    const worker = this.workers.get(queueName);
    if (worker) {
      await worker.resume();
      logger.info(`Queue ${queueName} resumed`);
    }
  }

  /**
   * Graceful shutdown
   */
  public async shutdown(): Promise<void> {
    logger.info('Shutting down optimized worker...');
    
    // Close all workers
    for (const [name, worker] of this.workers) {
      await worker.close();
      logger.info(`Worker ${name} closed`);
    }

    // Close all queue events
    for (const events of this.queueEvents.values()) {
      await events.close();
    }

    // Close all queues
    for (const queue of this.queues.values()) {
      await queue.close();
    }

    // Close connection
    this.connection.disconnect();
    
    logger.info('Optimized worker shutdown complete');
  }
}

// Export singleton instance
export const optimizedWorker = new OptimizedValidationWorker();

// Graceful shutdown handlers
process.on('SIGTERM', async () => {
  await optimizedWorker.shutdown();
  process.exit(0);
});

process.on('SIGINT', async () => {
  await optimizedWorker.shutdown();
  process.exit(0);
});
