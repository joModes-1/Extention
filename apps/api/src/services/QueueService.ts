// eslint-disable-next-line @typescript-eslint/no-require-imports
const Bull = require('bull');
import { CreditService } from './CreditService';
import { ValidationCache } from './ValidationCache';
import { TokenOptimizer } from './TokenOptimizer';

// Redis connection (use local Redis or cloud Redis)
const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';

export interface AIJobData {
  userId: string;
  userPlan?: 'free' | 'pro' | 'team' | 'enterprise';
  requestId: string;
  code: string;
  language: string;
  model: string;
  apiKey: string;
  estimatedTokens: {
    input: number;
    output: number;
  };
  options?: {
    streaming?: boolean;
    maxTokens?: number;
  };
}

export interface AIJobResult {
  success: boolean;
  result?: any;
  error?: string;
  creditsUsed?: number;
  cached?: boolean;
}

class QueueService {
  private validationQueue: Bull.Queue<AIJobData>;
  private static readonly MAX_WORKERS = 5; // Control concurrency
  private static readonly MAX_ATTEMPTS = 3; // Retry attempts
  private static readonly BACKOFF_DELAY = 5000; // 5 seconds

  constructor() {
    this.validationQueue = new Bull('ai-validation', redisUrl, {
      defaultJobOptions: {
        attempts: QueueService.MAX_ATTEMPTS,
        backoff: {
          type: 'exponential',
          delay: QueueService.BACKOFF_DELAY
        },
        removeOnComplete: 100,
        removeOnFail: 50
      },
      limiter: {
        max: 5,        // Max 5 jobs per second
        duration: 1000 // Per second
      }
    });

    this.setupWorkers();
    this.setupEventHandlers();
  }

  /**
   * CRITICAL FIX #91: Strip sensitive fields before storing in Redis
   */
  private computeJobData(data: AIJobData): Omit<AIJobData, 'apiKey'> & { apiKeyHash?: string } {
    // Don't store raw API key in Redis - use hash or omit entirely
    const { apiKey, ...safeData } = data;
    return {
      ...safeData,
      // Store a hash for debugging/tracking if needed, but never the actual key
      apiKeyHash: apiKey ? require('crypto').createHash('sha256').update(apiKey).digest('hex').substring(0, 16) : undefined
    };
  }

  /**
   * Add a job to the queue
   */
  async addJob(data: AIJobData): Promise<Bull.Job<AIJobData>> {
    // CRITICAL FIX #91: Store job without API key in Redis
    const jobData = this.computeJobData(data);
    return await this.validationQueue.add(jobData as AIJobData, {
      jobId: data.requestId,
      priority: this.getJobPriority(data.userPlan)
    });
  }

  /**
   * Get job status
   */
  async getJobStatus(jobId: string): Promise<Bull.JobStatus | null> {
    const job = await this.validationQueue.getJob(jobId);
    if (!job) return null;
    return await job.getState();
  }

  /**
   * Get job result
   */
  async getJobResult(jobId: string): Promise<AIJobResult | null> {
    const job = await this.validationQueue.getJob(jobId);
    if (!job) return null;
    
    const state = await job.getState();
    
    if (state === 'completed') {
      return job.returnvalue;
    } else if (state === 'failed') {
      return {
        success: false,
        error: job.failedReason || 'Job failed'
      };
    }
    
    return null;
  }

  /**
   * Setup queue workers
   */
  private setupWorkers(): void {
    this.validationQueue.process(
      QueueService.MAX_WORKERS,
      async (job: any) => {
        console.log(`[Queue] Processing job ${job.id} for user ${job.data.userId}`);
        
        try {
          return await this.processAIRequest(job.data);
        } catch (error) {
          console.error(`[Queue] Job ${job.id} failed:`, error);
          throw error;
        }
      }
    );
  }

  /**
   * Process AI request (called by worker)
   * CRITICAL FIX #92: Use atomic reserveAndDeduct to prevent double-spend
   * CRITICAL FIX #94: Only cache AFTER successful credit deduction
   */
  private async processAIRequest(data: AIJobData): Promise<AIJobResult> {
    const { userId, userPlan, code, language, model, apiKey, estimatedTokens } = data;

    // 1. Check cache first — include userPlan so free and pro results don't cross-contaminate
    const cacheKey = ValidationCache.generateKey(code, model, undefined, userPlan);
    const cached = await ValidationCache.get(cacheKey);
    
    if (cached) {
      console.log(`[Queue] Cache hit for job ${data.requestId}`);
      return {
        success: true,
        result: cached,
        creditsUsed: 0,
        cached: true
      };
    }

    // 2. Call AI API first (we'll deduct credits atomically after)
    let result: any;
    try {
      result = await this.callAIAPI(code, language, model, apiKey, data.options);
    } catch (error: any) {
      return {
        success: false,
        error: error.message || 'AI API call failed'
      };
    }
    
    // BYOK: user supplied their own API key → billed directly by provider, skip credit deduction
    if (apiKey) {
      await ValidationCache.set(ValidationCache.generateKey(code, model, undefined, userPlan), result);
      return { success: true, result, creditsUsed: 0, cached: false };
    }

    const inputTokens = TokenOptimizer.estimateTokens(code);
    const outputTokens = TokenOptimizer.estimateTokens(JSON.stringify(result));

    const deduction = await CreditService.reserveAndDeduct(userId, inputTokens, outputTokens);

    if (!deduction.success) {
      return {
        success: false,
        error: deduction.reason || 'Credit deduction failed'
      };
    }

    // CRITICAL FIX #94: Only cache AFTER successful credit deduction
    // Regenerate key (same params) to be explicit and avoid accidental key drift
    await ValidationCache.set(ValidationCache.generateKey(code, model, undefined, userPlan), result);

    return {
      success: true,
      result,
      creditsUsed: deduction.deducted,
      cached: false
    };
  }

  /**
   * Call AI API (placeholder - implement with actual DeepSeek API)
   */
  private async callAIAPI(
    code: string,
    language: string,
    model: string,
    apiKey: string,
    options?: AIJobData['options']
  ): Promise<any> {
    // TODO: Implement actual DeepSeek API call
    // This is a placeholder that simulates an AI response
    
    return new Promise((resolve) => {
      setTimeout(() => {
        resolve({
          issues: [
            {
              severity: 'warning',
              message: 'Consider adding error handling',
              line: 1
            }
          ],
          suggestions: ['Add try-catch blocks']
        });
      }, 1000); // Simulate 1s processing time
    });
  }

  /**
   * Setup event handlers for monitoring
   */
  private setupEventHandlers(): void {
    this.validationQueue.on('completed', (job: any, result: any) => {
      console.log(`[Queue] Job ${job.id} completed. Credits used: ${result?.creditsUsed || 0}`);
    });

    this.validationQueue.on('failed', (job: any, err: any) => {
      console.error(`[Queue] Job ${job.id} failed:`, err.message);
    });

    this.validationQueue.on('stalled', (job: any) => {
      console.warn(`[Queue] Job ${job.id} stalled`);
    });
  }

  /**
   * Get queue statistics
   */
  async getQueueStats(): Promise<{ waiting: number; active: number; completed: number; failed: number }> {
    const [waiting, active, completed, failed] = await Promise.all([
      this.validationQueue.getWaitingCount(),
      this.validationQueue.getActiveCount(),
      this.validationQueue.getCompletedCount(),
      this.validationQueue.getFailedCount()
    ]);

    return { waiting, active, completed, failed };
  }

  /**
   * Determine job priority based on the user's plan. Priority 1 = highest.
   * Sourced from the central plan config so all four plans are honored.
   */
  private getJobPriority(userPlan?: string): number {
    const { getPlanLimits } = require('../config/plans');
    return getPlanLimits(userPlan).queuePriority;
  }

  /**
   * Clean up old jobs
   * MAJOR FIX #97: Clean up stalled jobs and use aggressive removal to prevent API key persistence
   */
  async cleanup(): Promise<void> {
    // Clean up completed, failed, AND stalled jobs
    await this.validationQueue.clean(24 * 3600 * 1000, 'completed');
    await this.validationQueue.clean(7 * 24 * 3600 * 1000, 'failed');
    await this.validationQueue.clean(24 * 3600 * 1000, 'stalled'); // MAJOR FIX #97: Clean stalled jobs
    
    // Also clean waiting jobs that are too old (possible orphans)
    const waitingJobs = await this.validationQueue.getWaiting(0, 1000);
    const oldJobs = waitingJobs.filter((job: any) => {
      const age = Date.now() - (job.timestamp || 0);
      return age > 7 * 24 * 3600 * 1000; // Older than 7 days
    });
    for (const job of oldJobs) {
      await job.remove();
    }
  }
  
  /**
   * MAJOR FIX #97: Immediately remove job data after completion to prevent API key persistence
   */
  async removeJobImmediately(jobId: string): Promise<void> {
    const job = await this.validationQueue.getJob(jobId);
    if (job) {
      await job.remove();
    }
  }
}

// Export singleton instance
export const queueService = new QueueService();
