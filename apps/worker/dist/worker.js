"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
const agenda_1 = __importDefault(require("agenda"));
const config_1 = require("@ai-validator/api/config");
const orchestrator_1 = require("@ai-validator/api/orchestrator");
const ValidationCache_1 = require("@ai-validator/api/services/ValidationCache");
const logger_1 = require("@ai-validator/api/config/logger");
const UserConcurrencyService_1 = require("@ai-validator/api/services/UserConcurrencyService");
const validators_1 = require("@ai-validator/api/validators");
const manager_1 = require("@ai-validator/api/validators/manager");
const types_1 = require("@ai-validator/shared/types");
const mongoUri = process.env.MONGODB_URI || config_1.config.database.mongoUri;
const agenda = new agenda_1.default({
    db: { address: mongoUri, collection: 'agendaJobs' },
    processEvery: process.env.AGENDA_POLL_INTERVAL || '5 seconds',
    defaultConcurrency: parseInt(process.env.AGENDA_CONCURRENCY || '5')
});
agenda.define('ai-validation', { lockLifetime: 1000 * 60 * 10 }, async (job) => {
    const data = job.attrs.data || {};
    const userId = data.userId || 'anonymous';
    const isByok = !!data.isByok;
    const { acquired, leaseId } = await UserConcurrencyService_1.userConcurrencyService.acquireSlot(userId, isByok, data.userPlan);
    if (!acquired) {
        await job.schedule(new Date(Date.now() + 5000)).save();
        return;
    }
    const renewInterval = setInterval(() => {
        if (leaseId)
            UserConcurrencyService_1.userConcurrencyService.renewLease(userId, leaseId).catch(() => { });
    }, 5 * 60 * 1000);
    try {
        // Check cache before touching AI — skip the whole orchestration on a hit
        const preferences = data.preferences ?? data.options; // validate.ts sends 'preferences'
        const cacheKey = ValidationCache_1.ValidationCache.generateKey(data.content || '', '', preferences, data.userPlan);
        const cached = await ValidationCache_1.ValidationCache.get(cacheKey);
        if (cached) {
            job.attrs.data.result = { success: true, result: cached, creditsUsed: 0, cached: true };
            await job.save();
            return;
        }
        const result = await (0, orchestrator_1.orchestrateValidation)({
            content: data.content || '',
            fileName: data.fileName,
            language: data.language,
            preferences,
            mode: 'async',
            validatorType: undefined,
            userId,
            userPlan: data.userPlan || types_1.UserPlan.PRO
        });
        await ValidationCache_1.ValidationCache.set(cacheKey, result);
        // Write result onto job so the API polling endpoint can read it
        job.attrs.data.result = { success: true, result, creditsUsed: 0 };
        await job.save();
    }
    finally {
        clearInterval(renewInterval);
        if (leaseId)
            await UserConcurrencyService_1.userConcurrencyService.releaseSlot(userId, leaseId);
    }
});
async function start() {
    logger_1.logger.info('[Worker] Initializing validators...');
    await (0, validators_1.loadValidators)();
    await manager_1.validatorManager.initialize();
    logger_1.logger.info('[Worker] Validators ready.');
    await agenda.start();
    logger_1.logger.info('[Worker] Started — polling MongoDB for jobs');
}
start().catch(err => {
    logger_1.logger.error('[Worker] Failed to start:', err);
    process.exit(1);
});
async function shutdown() {
    await agenda.stop();
    logger_1.logger.info('[Worker] Stopped');
    process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
//# sourceMappingURL=worker.js.map