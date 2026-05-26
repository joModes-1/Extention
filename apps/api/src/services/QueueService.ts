import Agenda from 'agenda';
import { config } from '../config';
import { logger } from '../config/logger';
import { userConcurrencyService } from './UserConcurrencyService';

export interface AIJobData {
  userId: string;
  userPlan?: 'free' | 'pro' | 'team' | 'enterprise';
  requestId: string;
  content?: string;
  fileName?: string;
  fileType?: string;
  language?: string;
  model?: string;
  // apiKey is never stored — strip it and record the boolean flag instead
  apiKey?: string;
  isByok?: boolean;
  estimatedTokens?: { input: number; output: number };
  options?: Record<string, any>;
  // Populated by the worker after completion so polling can read it
  result?: any;
}

export interface AIJobResult {
  success: boolean;
  result?: any;
  error?: string;
  creditsUsed?: number;
  cached?: boolean;
}

export class QueueService {
  private agenda: Agenda;
  private readonly mongoUri: string;

  constructor() {
    this.mongoUri = process.env.MONGODB_URI || config.database.mongoUri;
    this.agenda = new Agenda({
      db: { address: this.mongoUri, collection: 'agendaJobs' }
      // No processEvery / defaultConcurrency — this instance only enqueues and
      // queries status. Processing is owned by worker.ts.
    });
    
    this.agenda.on('ready', () => {
      logger.info('[QueueService] Agenda connected to MongoDB');
    });
    
    this.agenda.on('error', (err) => {
      logger.error('[QueueService] Agenda connection error:', err);
    });
  }

  /**
   * Strip apiKey before persisting, record the boolean flag for credit logic.
   * Routes determine isByok upstream (checkCreditsMiddleware) and don't pass apiKey
   * here — preserve the route's decision instead of forcing it to false.
   */
  private computeJobData(data: AIJobData): Omit<AIJobData, 'apiKey'> {
    const { apiKey, ...safeData } = data as any;
    const isByok = safeData.isByok ?? !!apiKey;
    return { ...safeData, isByok };
  }

  /**
   * Add a job to the queue
   */
  async addJob(data: AIJobData): Promise<any> {
    const jobData = this.computeJobData(data);
    const job = this.agenda.create('ai-validation', jobData as any);
    try {
      job.unique({ 'data.requestId': data.requestId });
    } catch {
      // older agenda versions may not support unique()
    }
    // schedule(new Date()) sets nextRunAt to now so the worker's poll picks it up
    // immediately. Without this, save() writes the job with no nextRunAt and it
    // sits in MongoDB forever — Agenda only dequeues jobs where nextRunAt <= now.
    job.schedule(new Date());
    await job.save();
    logger.info(`[QueueService] Job queued ${data.requestId}`);
    return job;
  }

  /**
   * Check whether a user is allowed to enqueue another job.
   */
  async canEnqueue(userId: string, isByok: boolean, userPlan?: string): Promise<boolean> {
    return userConcurrencyService.canEnqueue(userId, isByok, userPlan);
  }

  /**
   * Get job status
   */
  async getJobStatus(jobId: string): Promise<string | null> {
    const jobs = await this.agenda.jobs({ 'data.requestId': jobId });
    if (!jobs || jobs.length === 0) return null;
    const j = jobs[0];
    if (j.attrs.failedAt) return 'failed';
    if (j.attrs.lastFinishedAt) return 'completed';
    if (j.attrs.lockedAt) return 'active';
    return 'waiting';
  }

  /**
   * Get job result
   */
  async getJobResult(jobId: string): Promise<AIJobResult | null> {
    const jobs = await this.agenda.jobs({ 'data.requestId': jobId });
    if (!jobs || jobs.length === 0) return null;
    const j = jobs[0];
    if (j.attrs.failedAt) {
      return { success: false, error: (j.attrs as any).failReason || 'Job failed' };
    }
    if (j.attrs.lastFinishedAt) {
      return j.attrs.data?.result ?? null;
    }
    return null;
  }

  /**
   * Get job by request ID
   */
  async getJobByRequestId(jobId: string): Promise<any | null> {
    const jobs = await this.agenda.jobs({ 'data.requestId': jobId });
    if (!jobs || jobs.length === 0) return null;
    return jobs[0].attrs;
  }

  /**
   * Remove job data
   */
  async removeJobImmediately(jobId: string): Promise<void> {
    await this.agenda.cancel({ 'data.requestId': jobId });
  }

  /**
   * Get queue statistics
   */
  async getQueueStats(): Promise<{ waiting: number; active: number; completed: number; failed: number }> {
    const jobs = await this.agenda.jobs({});
    const stats = { waiting: 0, active: 0, completed: 0, failed: 0 };
    for (const j of jobs) {
      if (j.attrs.failedAt) stats.failed++;
      else if (j.attrs.lastFinishedAt) stats.completed++;
      else if (j.attrs.lockedAt) stats.active++;
      else stats.waiting++;
    }
    return stats;
  }

  /**
   * Clean up old jobs
   */
  async cleanup(): Promise<void> {
    const cutoff = new Date(Date.now() - 24 * 3600 * 1000); // 24 hours
    await this.agenda.cancel({ lastFinishedAt: { $lt: cutoff } } as any);
  }
}

export const queueService = new QueueService();
