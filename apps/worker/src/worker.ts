import 'dotenv/config';
import Agenda from 'agenda';
import { config } from '@ai-validator/api/config';
import { orchestrateValidation } from '@ai-validator/api/orchestrator';
// ValidationCache (in-memory) removed from worker — C-04.
// orchestrateValidation() already checks DiskCache (shared across all processes).
// Having a separate per-process in-memory cache here caused divergence on the
// same key between API instances and the three worker instances.
import { DiskCache } from '@ai-validator/api/services/DiskCache';
import { CreditService } from '@ai-validator/api/services/CreditService';
import { connectDatabase } from '@ai-validator/api/config/database';
import { logger } from '@ai-validator/api/config/logger';
import { userConcurrencyService } from '@ai-validator/api/services/UserConcurrencyService';
import { loadValidators } from '@ai-validator/api/validators';
import { validatorManager } from '@ai-validator/api/validators/manager';
import { UserPlan } from '@ai-validator/shared/types';

const mongoUri = process.env.MONGODB_URI || config.database.mongoUri;

// Transient DNS/network errors (querySrv ETIMEOUT, ENOTFOUND, EAI_AGAIN) hit the
// mongodb+srv:// SRV lookup on flaky home/ISP DNS. They are momentary — a retry
// almost always succeeds. Wrap an operation so a blip doesn't fail the whole job.
function isTransientDnsError(err: any): boolean {
  const msg = String(err?.message || err);
  return /querySrv|ETIMEOUT|ENOTFOUND|EAI_AGAIN|ServerSelectionTimeout|getaddrinfo|ECONNRESET|topology was destroyed/i.test(msg);
}

async function withDnsRetry<T>(label: string, fn: () => Promise<T>): Promise<T> {
  const MAX = 4;
  let lastErr: any;
  for (let attempt = 1; attempt <= MAX; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      lastErr = err;
      if (!isTransientDnsError(err) || attempt === MAX) throw err;
      const delay = Math.min(1000 * 2 ** (attempt - 1), 8000); // 1s,2s,4s
      logger.warn(`[Worker] ${label} hit transient DNS/network error (attempt ${attempt}/${MAX}): ${err?.message}. Retrying in ${delay}ms...`);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}

const agenda = new Agenda({
  db: { address: mongoUri, collection: 'agendaJobs' },
  processEvery: process.env.AGENDA_POLL_INTERVAL || '5 seconds',
  defaultConcurrency: parseInt(process.env.AGENDA_CONCURRENCY || '5')
});

// Resolved once validators are loaded — handlers await this before touching AI
// eslint-disable-next-line prefer-const
let validatorsInitPromise!: Promise<void>;

// lockLifetime must outlast the longest job. Agenda treats a lock older than this as
// abandoned and hands the job to another slot, so a job still running gets run AGAIN —
// and billed again. At 2 min that happened to every review whose AI call took longer
// (one file ran three times). 10 min sits above the 4-min validator timeout
// (apps/api/src/orchestrator/runner.ts) plus queueing and lint, matches the
// extension's 10-min wait for a result, and stays under the 12-min concurrency
// lease (LEASE_TTL_MS in UserConcurrencyService, which already assumed 10 min).
agenda.define('ai-validation', { lockLifetime: 1000 * 60 * 10 }, async (job: any) => {
  const data = job.attrs.data || {};
  const userId: string = data.userId || 'anonymous';
  const isByok: boolean = !!data.isByok;

  // Wait for validators if still loading (~25s window after a cold restart)
  await validatorsInitPromise;

  // Retry slot acquisition up to 6 times (30s total) before giving up.
  // Previously this did job.schedule().save(); return — which caused Agenda to
  // set lastFinishedAt and mark the job "completed" with a null result.
  let acquired = false;
  let leaseId: string | undefined;
  for (let attempt = 0; attempt < 6; attempt++) {
    const slot = await userConcurrencyService.acquireSlot(userId, isByok, data.userPlan);
    if (slot.acquired) { acquired = true; leaseId = slot.leaseId; break; }
    if (attempt < 5) await new Promise(r => setTimeout(r, 5000));
  }
  if (!acquired) {
    throw new Error('Concurrency slot unavailable after 30s');
  }

  const renewInterval = setInterval(() => {
    if (leaseId) userConcurrencyService.renewLease(userId, leaseId).catch(() => {});
  }, 5 * 60 * 1000);

  try {
    // DiskCache is checked inside orchestrateValidation() — no pre-check needed here.
    const preferences = data.preferences ?? data.options;

    const result = await withDnsRetry('orchestrateValidation', () => orchestrateValidation({
      content: data.content || '',
      fileName: data.fileName,
      language: data.language,
      preferences,
      mode: 'async',
      validatorType: undefined,
      userId,
      userPlan: (data.userPlan as UserPlan) || UserPlan.PRO,
      // Multi-file jobs (Validate Custom Files / batch) carry the real files in
      // `fileList` with multiFileMode=true; `content` is just a "BATCH_MODE"
      // placeholder to satisfy the request schema. The orchestrator already
      // supports per-file validation, but ONLY if these two fields reach it.
      // Forwarding them was missing here — so multi-file jobs fell into
      // single-file mode and validated the "BATCH_MODE" string, spending tokens
      // and returning zero issues. Forward them so the real files are reviewed.
      multiFileMode: data.multiFileMode,
      fileList: data.fileList
    } as any));

    // Deduct credits using the actual token count the orchestrator reports.
    // BYOK users pay their own provider directly, so we skip them. Failures here
    // must NOT fail the job — billing is best-effort; the validation result still
    // belongs to the user.
    //
    // CACHE HIT: when orchestrateValidation returns a DiskCache hit it preserves
    // the original run's stats.totalTokensUsed but sets stats.cacheHit = true. No
    // AI call was made on this run, so deducting again would double-charge the
    // user for a single real validation. Skip deduction entirely on cache hits.
    const fromCache = !!(result as any)?.stats?.cacheHit;
    const stats = (result as any)?.stats ?? {};
    const tokensUsed = stats.totalTokensUsed ?? 0;
    // Real provider input/output split (falls back to charging the combined
    // total as input if a validator didn't report the split).
    const inTok = stats.totalInputTokens ?? 0;
    const outTok = stats.totalOutputTokens ?? 0;
    if (!isByok && !fromCache && tokensUsed > 0 && userId && userId !== 'anonymous') {
      try {
        if (inTok + outTok > 0) await CreditService.deductActual(userId, inTok, outTok);
        else await CreditService.deductActual(userId, tokensUsed, 0);
        logger.info(`[Worker] Deducted ${tokensUsed} tokens (in=${inTok}, out=${outTok}) for user ${userId}`);
      } catch (creditErr) {
        logger.error(`[Worker] Credit deduction failed for ${userId}:`, creditErr);
      }
    } else if (fromCache) {
      logger.info(`[Worker] Cache hit — no token deduction for user ${userId} (would have been ${tokensUsed})`);
    }
    // creditsUsed reported to the client reflects what was actually charged.
    const creditsCharged = fromCache ? 0 : tokensUsed;

    // Write result onto job so the API polling endpoint can read it.
    // creditsUsed = what was actually charged (0 on cache hits).
    job.attrs.data.result = { success: true, result, creditsUsed: creditsCharged };
    await job.save();
  } finally {
    clearInterval(renewInterval);
    if (leaseId) await userConcurrencyService.releaseSlot(userId, leaseId);
  }
});

// Agenda-native retry (A-P2-03). When a job handler throws, Agenda increments
// failCount and emits 'fail'. We reschedule with exponential backoff until
// failCount exceeds maxRetries (carried in job data by QueueService.addJob).
agenda.on('fail:ai-validation', async (err: Error, job: any) => {
  const maxRetries: number = job.attrs.data?.maxRetries ?? 0;
  const failCount: number = job.attrs.failCount ?? 0;
  if (failCount > 0 && failCount <= maxRetries) {
    const baseDelay: number = job.attrs.data?.retryDelayMs ?? 5000;
    const delay = baseDelay * Math.pow(2, failCount - 1); // 5s, 10s, 20s
    logger.warn(`[Worker] Job failed (attempt ${failCount}/${maxRetries}), retrying in ${delay}ms: ${err?.message}`);
    job.schedule(new Date(Date.now() + delay));
    await job.save();
  } else {
    logger.error(`[Worker] Job permanently failed after ${failCount} attempts: ${err?.message}`);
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

  await DiskCache.init();
  logger.info(`[Worker] Disk cache directory: ${DiskCache.getCacheDir()}`);

  // Assign validatorsInitPromise BEFORE agenda.start() so the job handler can
  // always await it — even for jobs that fire during the ~25s load window.
  logger.info('[Worker] Initializing validators...');
  validatorsInitPromise = loadValidators()
    .then(() => validatorManager.initialize())
    .then(() => { logger.info('[Worker] Validators ready.'); });

  // Start polling immediately so jobs queued during restart aren't stalled.
  // Handlers await validatorsInitPromise and will wait in-place until ready.
  await agenda.start();
  logger.info('[Worker] Started — polling MongoDB for jobs');

  await validatorsInitPromise;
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
