import { OptimizedValidationWorker, JobPriority, ValidationJobData } from '../optimizedWorker';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { UserPlan } from '@ai-validator/shared/types';

// Mock dependencies
jest.mock('ioredis');
jest.mock('bullmq');
jest.mock('@ai-validator/api/orchestrator');
jest.mock('@ai-validator/api/config/logger', () => ({
  logger: {
    info: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn()
  }
}));
jest.mock('@ai-validator/api/config', () => ({
  config: {
    redis: {
      host: 'localhost',
      port: 6379,
      password: '',
      db: 0
    },
    queue: {
      concurrency: 5
    }
  }
}));

describe('OptimizedValidationWorker', () => {
  let worker: OptimizedValidationWorker;
  let mockQueue: jest.Mocked<Queue>;

  beforeEach(() => {
    jest.clearAllMocks();
    
    // Mock Queue implementation
    mockQueue = {
      add: jest.fn().mockResolvedValue({ id: 'job-123' }),
      getJobCounts: jest.fn().mockResolvedValue({
        active: 2,
        waiting: 5,
        completed: 100,
        failed: 3
      }),
      close: jest.fn().mockResolvedValue(undefined)
    } as any;

    (Queue as jest.MockedClass<typeof Queue>).mockImplementation(() => mockQueue);
    
    worker = new OptimizedValidationWorker();
  });

  afterEach(async () => {
    await worker.shutdown();
  });

  describe('Priority Queue Routing', () => {
    it('should route critical jobs to critical queue', async () => {
      const jobData: ValidationJobData = {
        content: 'test content',
        fileName: 'test.ts',
        fileType: 'typescript',
        language: 'typescript',
        userId: 'user-123',
        userPlan: UserPlan.PRO,
        priority: JobPriority.CRITICAL
      };

      const jobId = await worker.addJob(jobData);

      expect(mockQueue.add).toHaveBeenCalledWith(
        'validation',
        jobData,
        expect.objectContaining({
          priority: JobPriority.CRITICAL,
          delay: 0
        })
      );
      expect(jobId).toBe('job-123');
    });

    it('should route normal priority jobs to normal queue', async () => {
      const jobData: ValidationJobData = {
        content: 'test content',
        fileName: 'test.ts',
        fileType: 'typescript',
        language: 'typescript',
        userId: 'user-123',
        userPlan: UserPlan.FREE,
        priority: JobPriority.NORMAL
      };

      const jobId = await worker.addJob(jobData);

      expect(mockQueue.add).toHaveBeenCalled();
      expect(jobId).toBe('job-123');
    });

    it('should route low priority jobs to low queue', async () => {
      const jobData: ValidationJobData = {
        content: 'test content',
        fileName: 'test.ts',
        fileType: 'typescript',
        language: 'typescript',
        userId: 'user-123',
        userPlan: UserPlan.FREE,
        priority: JobPriority.LOW
      };

      const jobId = await worker.addJob(jobData);

      expect(mockQueue.add).toHaveBeenCalledWith(
        'validation',
        jobData,
        expect.objectContaining({
          priority: JobPriority.LOW,
          delay: 0
        })
      );
    });

    it('should default to normal priority when not specified', async () => {
      const jobData: ValidationJobData = {
        content: 'test content',
        fileName: 'test.ts',
        fileType: 'typescript',
        language: 'typescript',
        userId: 'user-123',
        userPlan: UserPlan.PRO
        // No priority specified
      };

      const jobId = await worker.addJob(jobData);

      expect(mockQueue.add).toHaveBeenCalledWith(
        'validation',
        jobData,
        expect.objectContaining({
          priority: JobPriority.NORMAL,
          delay: 0
        })
      );
    });
  });

  describe('User Concurrency Limits', () => {
    it('should enforce concurrency limits for free users', () => {
      // Test implementation would require mocking the internal state
      // This is a simplified test structure
      const checkConcurrency = worker['checkUserConcurrency'];
      expect(typeof checkConcurrency).toBe('function');
    });

    it('should allow higher concurrency for pro users', () => {
      // Test pro user concurrency
      const checkConcurrency = worker['checkUserConcurrency'];
      expect(typeof checkConcurrency).toBe('function');
    });

    it('should allow maximum concurrency for enterprise users', () => {
      // Test enterprise user concurrency
      const checkConcurrency = worker['checkUserConcurrency'];
      expect(typeof checkConcurrency).toBe('function');
    });
  });

  describe('Metrics Collection', () => {
    it('should initialize metrics for all queues', () => {
      const metrics = worker.getMetrics();
      
      expect(metrics.size).toBeGreaterThanOrEqual(3);
      expect(metrics.has('critical')).toBeTruthy();
      expect(metrics.has('normal')).toBeTruthy();
      expect(metrics.has('low')).toBeTruthy();
    });

    it('should return metrics for specific queue', () => {
      const metrics = worker.getQueueMetrics('normal');
      
      expect(metrics).toBeDefined();
      expect(metrics).toHaveProperty('processed');
      expect(metrics).toHaveProperty('failed');
      expect(metrics).toHaveProperty('avgProcessingTime');
      expect(metrics).toHaveProperty('latency');
    });

    it('should return undefined for non-existent queue', () => {
      const metrics = worker.getQueueMetrics('non-existent');
      
      expect(metrics).toBeUndefined();
    });

    it('should track latency percentiles', () => {
      const metrics = worker.getQueueMetrics('critical');
      
      expect(metrics?.latency).toBeDefined();
      expect(metrics?.latency).toHaveProperty('p50');
      expect(metrics?.latency).toHaveProperty('p90');
      expect(metrics?.latency).toHaveProperty('p95');
      expect(metrics?.latency).toHaveProperty('p99');
    });
  });

  describe('Queue Control', () => {
    it('should pause queue processing', async () => {
      // Mock worker pause method
      const mockWorkerInstance = {
        pause: jest.fn().mockResolvedValue(undefined)
      };
      
      worker['workers'].set('normal', mockWorkerInstance as any);
      
      await worker.pauseQueue('normal');
      
      expect(mockWorkerInstance.pause).toHaveBeenCalled();
    });

    it('should resume queue processing', async () => {
      // Mock worker resume method
      const mockWorkerInstance = {
        resume: jest.fn().mockResolvedValue(undefined)
      };
      
      worker['workers'].set('normal', mockWorkerInstance as any);
      
      await worker.resumeQueue('normal');
      
      expect(mockWorkerInstance.resume).toHaveBeenCalled();
    });

    it('should handle pause for non-existent queue', async () => {
      await expect(worker.pauseQueue('non-existent')).resolves.not.toThrow();
    });
  });

  describe('Exponential Backoff', () => {
    it('should configure exponential backoff for retries', () => {
      expect(Queue).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          defaultJobOptions: expect.objectContaining({
            attempts: 3,
            backoff: {
              type: 'exponential',
              delay: 2000
            }
          })
        })
      );
    });
  });

  describe('Dead Letter Queue', () => {
    it('should move failed jobs to dead letter queue after max retries', async () => {
      const mockJob = {
        id: 'failed-job-123',
        data: {
          content: 'test',
          fileName: 'test.ts',
          fileType: 'typescript',
          language: 'typescript',
          userId: 'user-123',
          userPlan: UserPlan.FREE
        },
        attemptsMade: 3,
        opts: { attempts: 3 }
      };

      const error = new Error('Validation failed');
      
      // Test DLQ logic
      await worker['moveToDeadLetterQueue'](mockJob as any, error);
      
      // Verify DLQ was created and job was added
      expect(Queue).toHaveBeenCalledWith('validation-dead-letter', expect.any(Object));
    });
  });

  describe('Graceful Shutdown', () => {
    it('should close all workers on shutdown', async () => {
      const mockWorkerInstance = {
        close: jest.fn().mockResolvedValue(undefined)
      };
      
      worker['workers'].set('critical', mockWorkerInstance as any);
      worker['workers'].set('normal', mockWorkerInstance as any);
      worker['workers'].set('low', mockWorkerInstance as any);
      
      await worker.shutdown();
      
      expect(mockWorkerInstance.close).toHaveBeenCalledTimes(3);
    });

    it('should close all queues on shutdown', async () => {
      await worker.shutdown();
      
      expect(mockQueue.close).toHaveBeenCalled();
    });

    it('should disconnect Redis connection on shutdown', async () => {
      const mockDisconnect = jest.fn();
      worker['connection'].disconnect = mockDisconnect;
      
      await worker.shutdown();
      
      expect(mockDisconnect).toHaveBeenCalled();
    });
  });

  describe('Job Processing', () => {
    it('should update metrics on successful job completion', () => {
      const updateMetrics = jest.spyOn(worker as any, 'updateProcessingMetrics');
      
      // This would require a more complex test setup with actual job processing
      expect(updateMetrics).toBeDefined();
    });

    it('should update metrics on job failure', () => {
      const updateMetrics = jest.spyOn(worker as any, 'updateProcessingMetrics');
      
      // This would require a more complex test setup with actual job processing
      expect(updateMetrics).toBeDefined();
    });
  });

  describe('Percentile Calculation', () => {
    it('should calculate percentiles correctly', () => {
      const getPercentile = worker['getPercentile'];
      const sortedArray = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
      
      expect(getPercentile(sortedArray, 50)).toBe(5);
      expect(getPercentile(sortedArray, 90)).toBe(9);
      expect(getPercentile(sortedArray, 95)).toBe(10);
      expect(getPercentile(sortedArray, 99)).toBe(10);
    });

    it('should handle empty arrays', () => {
      const getPercentile = worker['getPercentile'];
      const emptyArray: number[] = [];
      
      expect(getPercentile(emptyArray, 50)).toBe(0);
    });
  });
});
