import 'dotenv/config';
import Agenda from 'agenda';
import { config } from '@ai-validator/api/config';
import { orchestrateValidation } from '@ai-validator/api/orchestrator';
import { ValidationCache } from '@ai-validator/api/services/ValidationCache';
import { DiskCache } from '@ai-validator/api/services/DiskCache';
import { CreditService } from '@ai-validator/api/services/CreditService';
import { connectDatabase } from '@ai-validator/api/config/database';
import { logger } from '@ai-validator/api/config/logger';
import { userConcurrencyService } from '@ai-validator/api/services/UserConcurrencyService';
import { loadValidators } from '@ai-validator/api/validators';
import { validatorManager } from '@ai-validator/api/validators/manager';
import { UserPlan } from '@ai-validator/shared/types';

const mongoUri = process.env.MONGODB_URI || config.database.mongoUri;

const agenda = new Agenda({
  db: { address: mongoUri, collection: 'agendaJobs' },
  processEvery: process.env.AGENDA_POLL_INTERVAL || '5 seconds',
  defaultConcurrency: parseInt(process.env.AGENDA_CONCURRENCY || '5')
});

agenda.define('ai-validation', { lockLifetime: 1000 * 60 * 10 }, async (job: any) => {
  const data = job.attrs.data || {};
  const userId: string = data.userId || 'anonymous';
  const isByok: boolean = !!data.isByok;

  const { acquired, leaseId } = await userConcurrencyService.acquireSlot(userId, isByok, data.userPlan);
  if (!acquired) {
    await job.schedule(new Date(Date.now() + 5000)).save();
    return;
  }

  const renewInterval = setInterval(() => {
    if (leaseId) userConcurrencyService.renewLease(userId, leaseId).catch(() => {});
  }, 5 * 60 * 1000);

  try {
    // Check cache before touching AI — skip the whole orchestration on a hit
    const preferences = data.preferences ?? data.options; // validate.ts sends 'preferences'
    const cacheKey = ValidationCache.generateKey(
      data.content || '', '', preferences, data.userPlan
    );
    const cached = await ValidationCache.get(cacheKey);
    if (cached) {
      job.attrs.data.result = { success: true, result: cached, creditsUsed: 0, cached: true };
      await job.save();
      return;
    }

    const result = await orchestrateValidation({
      content: data.content || '',
      fileName: data.fileName,
      language: data.language,
      preferences,
      mode: 'async',
      validatorType: undefined,
      userId,
      userPlan: (data.userPlan as UserPlan) || UserPlan.PRO
    });

    await ValidationCache.set(cacheKey, result);

    // Deduct credits using the actual token count the orchestrator reports.
    // BYOK users pay their own provider directly, so we skip them. Failures here
    // must NOT fail the job — billing is best-effort; the validation result still
    // belongs to the user.
    const tokensUsed = (result as any)?.stats?.totalTokensUsed ?? 0;
    if (!isByok && tokensUsed > 0 && userId && userId !== 'anonymous') {
      try {
        await CreditService.deductActual(userId, tokensUsed);
        logger.info(`[Worker] Deducted ${tokensUsed} tokens for user ${userId}`);
      } catch (creditErr) {
        logger.error(`[Worker] Credit deduction failed for ${userId}:`, creditErr);
      }
    }

    // Write result onto job so the API polling endpoint can read it
    job.attrs.data.result = { success: true, result, creditsUsed: tokensUsed };
    await job.save();
  } finally {
    clearInterval(renewInterval);
    if (leaseId) await userConcurrencyService.releaseSlot(userId, leaseId);
  }
});

async function start() {
  // Connect Mongoose BEFORE anything that uses Mongoose models. CreditService.
  // deductActual hits the Credit model — without a connection Mongoose buffers
  // the op for 10s and then throws, our worker catches the throw, the job is
  // marked complete, and the user's balance silently stays the same. That's
  // what caused "credits not moving after validation".
  await connectDatabase();
  logger.info('[Worker] Mongoose connected.');

  logger.info('[Worker] Initializing validators...');
  await loadValidators();
  await validatorManager.initialize();
  logger.info('[Worker] Validators ready.');

  // Initialize disk cache so we log the resolved path. This is the same shared
  // directory the API also uses (anchored to __dirname, not cwd) — see DiskCache.ts.
  await DiskCache.init();
  logger.info(`[Worker] Disk cache directory: ${DiskCache.getCacheDir()}`);

  await agenda.start();
  logger.info('[Worker] Started — polling MongoDB for jobs');
}

start().catch(err => {
  logger.error('[Worker] Failed to start:', err);
  process.exit(1);
});

async function shutdown() {
  await agenda.stop();
  logger.info('[Worker] Stopped');
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
