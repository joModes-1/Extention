import { MongoClient, Collection } from 'mongodb';
import { randomUUID } from 'crypto';
import { config } from '../config';

const INFLIGHT_LIMITS: Record<string, number> = {
  free: 1,
  pro: 3,
  team: 5,
  enterprise: 10
};

const QUEUED_LIMITS: Record<string, number> = {
  free: 3,
  pro: 10,
  team: 25,
  enterprise: 100
};

// BYOK users cap at 1 inflight regardless of plan — they use their own API key
// but still consume server compute, so we enforce strict limits
const BYOK_INFLIGHT_LIMIT = 1;
const BYOK_QUEUED_LIMIT = 5;
const LEASE_TTL_MS = 12 * 60 * 1000; // 12 min (> job lockLifetime of 10 min)

class UserConcurrencyService {
  private client?: MongoClient;
  // Single promise prevents concurrent callers from each opening their own connection
  private connectPromise?: Promise<MongoClient>;

  private get mongoUri(): string {
    return process.env.MONGODB_URI || config.database.mongoUri;
  }

  private async getClient(): Promise<MongoClient> {
    if (this.client) return this.client;
    if (!this.connectPromise) {
      this.connectPromise = (async () => {
        const client = new MongoClient(this.mongoUri, { maxPoolSize: 5 });
        await client.connect();
        this.client = client;
        await this.ensureIndexes();
        return client;
      })();
    }
    return this.connectPromise;
  }

  private async getCollection(name: string): Promise<Collection> {
    const client = await this.getClient();
    return client.db(config.database.dbName || undefined).collection(name);
  }

  private async ensureIndexes(): Promise<void> {
    const db = this.client!.db(config.database.dbName || undefined);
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
  async acquireSlot(
    userId: string,
    isByok: boolean,
    userPlan?: string
  ): Promise<{ acquired: boolean; leaseId?: string }> {
    const limit = isByok ? BYOK_INFLIGHT_LIMIT : (INFLIGHT_LIMITS[userPlan as string] ?? 1);
    const coll = await this.getCollection('user_concurrency_leases');
    const now = new Date();

    // Re-check count AFTER insert attempt to close the TOCTOU gap.
    // Two workers could both count 0 and both insert — after inserting we verify
    // the true count and roll back if we exceeded the limit.
    const leaseId = randomUUID();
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
      await coll.deleteOne({ userId, leaseId }).catch(() => {});
      return { acquired: false };
    }

    return { acquired: true, leaseId };
  }

  async releaseSlot(userId: string, leaseId: string): Promise<void> {
    try {
      const coll = await this.getCollection('user_concurrency_leases');
      await coll.deleteOne({ userId, leaseId });
    } catch {
      // best effort — TTL will clean up if this fails
    }
  }

  /**
   * Extend lease expiry mid-job so long-running jobs don't get falsely evicted.
   * Call every ~5 min for jobs that may run longer than LEASE_TTL_MS.
   */
  async renewLease(userId: string, leaseId: string): Promise<void> {
    try {
      const coll = await this.getCollection('user_concurrency_leases');
      await coll.updateOne(
        { userId, leaseId },
        { $set: { expiresAt: new Date(Date.now() + LEASE_TTL_MS) } }
      );
    } catch {
      // best effort
    }
  }

  /**
   * Check whether a user is allowed to enqueue another job (queued limit, not inflight).
   * Counts waiting Agenda jobs — only valid when QUEUE_DRIVER=agenda.
   */
  async canEnqueue(userId: string, isByok: boolean, userPlan?: string): Promise<boolean> {
    const limit = isByok ? BYOK_QUEUED_LIMIT : (QUEUED_LIMITS[userPlan as string] ?? 3);
    const coll = await this.getCollection('agendaJobs');
    const queued = await coll.countDocuments({
      'data.userId': userId,
      lockedAt: null,
      lastFinishedAt: null,
      failedAt: null
    });
    return queued < limit;
  }

  async getInflightCount(userId: string): Promise<number> {
    const coll = await this.getCollection('user_concurrency_leases');
    return coll.countDocuments({ userId, expiresAt: { $gt: new Date() } });
  }
}

export const userConcurrencyService = new UserConcurrencyService();
export { INFLIGHT_LIMITS, BYOK_INFLIGHT_LIMIT, QUEUED_LIMITS, BYOK_QUEUED_LIMIT };
