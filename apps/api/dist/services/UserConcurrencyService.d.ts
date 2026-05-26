declare const INFLIGHT_LIMITS: Record<string, number>;
declare const QUEUED_LIMITS: Record<string, number>;
declare const BYOK_INFLIGHT_LIMIT = 1;
declare const BYOK_QUEUED_LIMIT = 5;
declare class UserConcurrencyService {
    private client?;
    private connectPromise?;
    private get mongoUri();
    private getClient;
    private getCollection;
    private ensureIndexes;
    /**
     * Try to acquire an inflight slot for a user.
     * Returns { acquired: true, leaseId } on success, { acquired: false } if at limit.
     * leaseId must be passed to releaseSlot() when the job finishes.
     */
    acquireSlot(userId: string, isByok: boolean, userPlan?: string): Promise<{
        acquired: boolean;
        leaseId?: string;
    }>;
    releaseSlot(userId: string, leaseId: string): Promise<void>;
    /**
     * Extend lease expiry mid-job so long-running jobs don't get falsely evicted.
     * Call every ~5 min for jobs that may run longer than LEASE_TTL_MS.
     */
    renewLease(userId: string, leaseId: string): Promise<void>;
    /**
     * Check whether a user is allowed to enqueue another job (queued limit, not inflight).
     * Counts waiting Agenda jobs — only valid when QUEUE_DRIVER=agenda.
     */
    canEnqueue(userId: string, isByok: boolean, userPlan?: string): Promise<boolean>;
    getInflightCount(userId: string): Promise<number>;
}
export declare const userConcurrencyService: UserConcurrencyService;
export { INFLIGHT_LIMITS, BYOK_INFLIGHT_LIMIT, QUEUED_LIMITS, BYOK_QUEUED_LIMIT };
//# sourceMappingURL=UserConcurrencyService.d.ts.map