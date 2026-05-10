import dotenv from 'dotenv';
import path from 'path';
import { Worker, Job } from 'bullmq';
import { orchestrateValidation } from '@ai-validator/api/orchestrator';
import { logger } from '@ai-validator/api/config/logger';
import { config } from '@ai-validator/api/config';

dotenv.config({ path: path.resolve(__dirname, '../../..', '.env') });
dotenv.config();

import { loadValidators } from '@ai-validator/api/validators';
import { validatorManager } from '@ai-validator/api/validators/manager';

async function init() {
  logger.info('Initializing worker-level validators...');
  await loadValidators();
  await validatorManager.initialize();
  logger.info('Worker validators initialized.');
}

init().catch(err => {
  logger.error('Failed to initialize worker validators:', err);
});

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

async function processValidationJob(job: Job) {
  const { 
    content, 
    fileName, 
    fileType, 
    language,
    userId,
    userPlan,
    preferences,
    selectionRanges,
    validatorType
  } = job.data;

  try {
    // Report progress
    await job.updateProgress({
      stage: 'running-local',
      percent: 20,
      message: 'Running local validators'
    });

    // Run orchestration
    const result = await orchestrateValidation({
      content,
      fileName,
      fileType,
      language,
      userId,
      userPlan,
      mode: 'async',
      preferences,
      selectionRanges,
      validatorType
    });

    // Report completion
    await job.updateProgress({
      stage: 'completed',
      percent: 100,
      message: 'Validation complete'
    });

    return result;
  } catch (error: any) {
    logger.error(`Job ${job.id} failed:`, error);
    throw error;
  }
}

// Create worker
const worker = new Worker(
  'validation',
  processValidationJob,
  {
    connection,
    concurrency: config.queue.concurrency
  }
);

// Worker event handlers
worker.on('completed', (job, _returnValue) => {
  logger.info(`Job ${job.id} completed successfully`);
});

worker.on('failed', (job, error) => {
  logger.error(`Job ${job?.id} failed:`, error);
});

worker.on('error', (error) => {
  logger.error('Worker error:', error);
});

// Graceful shutdown
process.on('SIGTERM', async () => {
  logger.info('SIGTERM received, shutting down worker...');
  await worker.close();
  process.exit(0);
});

process.on('SIGINT', async () => {
  logger.info('SIGINT received, shutting down worker...');
  await worker.close();
  process.exit(0);
});

logger.info(`Worker started with concurrency: ${config.queue.concurrency}`);
