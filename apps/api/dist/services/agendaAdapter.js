"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.agendaQueueService = exports.AgendaQueueService = void 0;
const agenda_1 = __importDefault(require("agenda"));
const config_1 = require("../config");
const logger_1 = require("../config/logger");
const UserConcurrencyService_1 = require("./UserConcurrencyService");
class AgendaQueueService {
    agenda;
    mongoUri;
    constructor() {
        this.mongoUri = process.env.MONGODB_URI || config_1.config.database.mongoUri;
        this.agenda = new agenda_1.default({
            db: { address: this.mongoUri, collection: 'agendaJobs' }
            // No processEvery / defaultConcurrency — this instance only enqueues and
            // queries status. Processing is owned by worker.ts.
        });
        // Trigger the lazy MongoDB connection immediately so the first addJob()
        // or getJobStatus() doesn't pay a cold-start penalty under load.
        this.agenda.on('ready', () => {
            logger_1.logger.info('[AgendaAdapter] MongoDB connection ready');
        });
        this.agenda.on('error', (err) => {
            logger_1.logger.error('[AgendaAdapter] MongoDB connection error:', err);
        });
    }
    /** Strip apiKey before persisting, record the boolean flag for credit logic. */
    computeJobData(data) {
        const { apiKey, ...safeData } = data;
        return { ...safeData, isByok: !!apiKey };
    }
    async addJob(data) {
        const jobData = this.computeJobData(data);
        const job = this.agenda.create('ai-validation', jobData);
        try {
            job.unique({ 'data.requestId': data.requestId });
        }
        catch {
            // older agenda versions may not support unique()
        }
        await job.save();
        logger_1.logger.info(`[Agenda] Job queued ${data.requestId}`);
        return job;
    }
    /**
     * Check whether a user is allowed to enqueue another job.
     * Call this at the API level before addJob() to prevent queue flooding.
     */
    async canEnqueue(userId, isByok, userPlan) {
        return UserConcurrencyService_1.userConcurrencyService.canEnqueue(userId, isByok, userPlan);
    }
    async getJobStatus(jobId) {
        const jobs = await this.agenda.jobs({ 'data.requestId': jobId });
        if (!jobs || jobs.length === 0)
            return null;
        const j = jobs[0];
        if (j.attrs.failedAt)
            return 'failed';
        if (j.attrs.lastFinishedAt)
            return 'completed';
        if (j.attrs.lockedAt)
            return 'active';
        return 'waiting';
    }
    async getJobResult(jobId) {
        const jobs = await this.agenda.jobs({ 'data.requestId': jobId });
        if (!jobs || jobs.length === 0)
            return null;
        const j = jobs[0];
        if (j.attrs.failedAt) {
            return { success: false, error: j.attrs.failReason || 'Job failed' };
        }
        if (j.attrs.lastFinishedAt) {
            return j.attrs.data?.result ?? null;
        }
        return null;
    }
    async getJobByRequestId(jobId) {
        const jobs = await this.agenda.jobs({ 'data.requestId': jobId });
        if (!jobs || jobs.length === 0)
            return null;
        return jobs[0].attrs;
    }
    async removeJobImmediately(jobId) {
        await this.agenda.cancel({ 'data.requestId': jobId });
    }
    async getQueueStats() {
        const jobs = await this.agenda.jobs({});
        const stats = { waiting: 0, active: 0, completed: 0, failed: 0 };
        for (const j of jobs) {
            if (j.attrs.failedAt)
                stats.failed++;
            else if (j.attrs.lastFinishedAt)
                stats.completed++;
            else if (j.attrs.lockedAt)
                stats.active++;
            else
                stats.waiting++;
        }
        return stats;
    }
    async cleanup() {
        const cutoff = new Date(Date.now() - 24 * 3600 * 1000);
        await this.agenda.cancel({ lastFinishedAt: { $lt: cutoff } });
    }
}
exports.AgendaQueueService = AgendaQueueService;
exports.agendaQueueService = new AgendaQueueService();
//# sourceMappingURL=agendaAdapter.js.map