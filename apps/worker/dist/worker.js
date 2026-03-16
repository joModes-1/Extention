"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const dotenv_1 = __importDefault(require("dotenv"));
const path_1 = __importDefault(require("path"));
const bullmq_1 = require("bullmq");
const orchestrator_1 = require("@ai-validator/api/orchestrator");
const logger_1 = require("@ai-validator/api/config/logger");
const config_1 = require("@ai-validator/api/config");
dotenv_1.default.config({ path: path_1.default.resolve(__dirname, '../../..', '.env') });
dotenv_1.default.config({ path: path_1.default.resolve(__dirname, '../../..', '.enV') });
dotenv_1.default.config();
function redisUrlToConnectionOptions(redisUrl) {
    const url = new URL(redisUrl);
    const dbFromPath = url.pathname?.startsWith('/') ? url.pathname.slice(1) : url.pathname;
    const db = dbFromPath ? parseInt(dbFromPath, 10) : undefined;
    const connectionOptions = {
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
        host: config_1.config.redis.host,
        port: config_1.config.redis.port,
        password: config_1.config.redis.password,
        db: config_1.config.redis.db
    };
async function processValidationJob(job) {
    const { content, fileName, fileType, language, userId, userPlan, preferences, selectionRanges, validatorType } = job.data;
    try {
        // Report progress
        await job.updateProgress({
            stage: 'running-local',
            percent: 20,
            message: 'Running local validators'
        });
        // Run orchestration
        const result = await (0, orchestrator_1.orchestrateValidation)({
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
    }
    catch (error) {
        logger_1.logger.error(`Job ${job.id} failed:`, error);
        throw error;
    }
}
// Create worker
const worker = new bullmq_1.Worker('validation', processValidationJob, {
    connection,
    concurrency: config_1.config.queue.concurrency
});
// Worker event handlers
worker.on('completed', (job, _returnValue) => {
    logger_1.logger.info(`Job ${job.id} completed successfully`);
});
worker.on('failed', (job, error) => {
    logger_1.logger.error(`Job ${job?.id} failed:`, error);
});
worker.on('error', (error) => {
    logger_1.logger.error('Worker error:', error);
});
// Graceful shutdown
process.on('SIGTERM', async () => {
    logger_1.logger.info('SIGTERM received, shutting down worker...');
    await worker.close();
    process.exit(0);
});
process.on('SIGINT', async () => {
    logger_1.logger.info('SIGINT received, shutting down worker...');
    await worker.close();
    process.exit(0);
});
logger_1.logger.info(`Worker started with concurrency: ${config_1.config.queue.concurrency}`);
//# sourceMappingURL=worker.js.map