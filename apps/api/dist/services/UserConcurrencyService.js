"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.BYOK_QUEUED_LIMIT = exports.QUEUED_LIMITS = exports.BYOK_INFLIGHT_LIMIT = exports.INFLIGHT_LIMITS = exports.userConcurrencyService = void 0;
const mongodb_1 = require("mongodb");
const crypto_1 = require("crypto");
const config_1 = require("../config");
const INFLIGHT_LIMITS = {
    free: 1,
    pro: 3,
    team: 5,
    enterprise: 10
};
exports.INFLIGHT_LIMITS = INFLIGHT_LIMITS;
const QUEUED_LIMITS = {
    free: 3,
    pro: 10,
    team: 25,
    enterprise: 100
};
exports.QUEUED_LIMITS = QUEUED_LIMITS;
// BYOK users cap at 1 inflight regardless of plan — they use their own API key
// but still consume server compute, so we enforce strict limits
const BYOK_INFLIGHT_LIMIT = 1;
exports.BYOK_INFLIGHT_LIMIT = BYOK_INFLIGHT_LIMIT;
const BYOK_QUEUED_LIMIT = 5;
exports.BYOK_QUEUED_LIMIT = BYOK_QUEUED_LIMIT;
const LEASE_TTL_MS = 12 * 60 * 1000; // 12 min (> job lockLifetime of 10 min)
class UserConcurrencyService {
    client;
    // Single promise prevents concurrent callers from each opening their own connection
    connectPromise;
    get mongoUri() {
        return process.env.MONGODB_URI || config_1.config.database.mongoUri;
    }
    async getClient() {
        if (this.client)
            return this.client;
        if (!this.connectPromise) {
            this.connectPromise = (async () => {
                const client = new mongodb_1.MongoClient(this.mongoUri, { maxPoolSize: 5 });
                await client.connect();
                this.client = client;
                await this.ensureIndexes();
                return client;
            })();
        }
        return this.connectPromise;
    }
    async getCollection(name) {
        const client = await this.getClient();
        return client.db(config_1.config.database.dbName || undefined).collection(name);
    }
    async ensureIndexes() {
        const db = this.client.db(config_1.config.database.dbName || undefined);
        const leaseColl = db.collection('user_concurrency_leases');
        // TTL index: MongoDB auto-expires stale leases when a worker crashes
        await leaseColl.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0, background: true });
        await leaseColl.createIndex({ userId: 1 }, { background: true });
        await leaseColl.createIndex({ userId: 1, leaseId: 1 }, { unique: true, background: true });
    }
    /**
     * Try to acquire an inflight slot for a user.
     * Returns { acquired: true, leaseId } on success, { acquired: false } if at limit.
     * leaseId must be passed to releaseSlot() when the job finishes.
     */
    async acquireSlot(userId, isByok, userPlan) {
        const limit = isByok ? BYOK_INFLIGHT_LIMIT : (INFLIGHT_LIMITS[userPlan] ?? 1);
        const coll = await this.getCollection('user_concurrency_leases');
        const now = new Date();
        // Re-check count AFTER insert attempt to close the TOCTOU gap.
        // Two workers could both count 0 and both insert — after inserting we verify
        // the true count and roll back if we exceeded the limit.
        const leaseId = (0, crypto_1.randomUUID)();
        await coll.insertOne({
            userId,
            leaseId,
            isByok,
            expiresAt: new Date(Date.now() + LEASE_TTL_MS),
            createdAt: now
        });
        const activeCount = await coll.countDocuments({ userId, expiresAt: { $gt: now } });
        if (activeCount > limit) {
            // We inserted one too many — roll back and tell caller to retry
            await coll.deleteOne({ userId, leaseId }).catch(() => { });
            return { acquired: false };
        }
        return { acquired: true, leaseId };
    }
    async releaseSlot(userId, leaseId) {
        try {
            const coll = await this.getCollection('user_concurrency_leases');
            await coll.deleteOne({ userId, leaseId });
        }
        catch {
            // best effort — TTL will clean up if this fails
        }
    }
    /**
     * Extend lease expiry mid-job so long-running jobs don't get falsely evicted.
     * Call every ~5 min for jobs that may run longer than LEASE_TTL_MS.
     */
    async renewLease(userId, leaseId) {
        try {
            const coll = await this.getCollection('user_concurrency_leases');
            await coll.updateOne({ userId, leaseId }, { $set: { expiresAt: new Date(Date.now() + LEASE_TTL_MS) } });
        }
        catch {
            // best effort
        }
    }
    /**
     * Check whether a user is allowed to enqueue another job (queued limit, not inflight).
     * Counts waiting Agenda jobs — only valid when QUEUE_DRIVER=agenda.
     */
    async canEnqueue(userId, isByok, userPlan) {
        const limit = isByok ? BYOK_QUEUED_LIMIT : (QUEUED_LIMITS[userPlan] ?? 3);
        const coll = await this.getCollection('agendaJobs');
        const queued = await coll.countDocuments({
            'data.userId': userId,
            lockedAt: null,
            lastFinishedAt: null,
            failedAt: null
        });
        return queued < limit;
    }
    async getInflightCount(userId) {
        const coll = await this.getCollection('user_concurrency_leases');
        return coll.countDocuments({ userId, expiresAt: { $gt: new Date() } });
    }
}
exports.userConcurrencyService = new UserConcurrencyService();
//# sourceMappingURL=UserConcurrencyService.js.map