export declare const DiskCache: {
    init(): Promise<void>;
    /** Inspect-only helper for diagnostics — useful in tests and ops scripts. */
    getCacheDir(): string;
    get(key: string): Promise<any | null>;
    set(key: string, data: any, ttlSeconds: number): Promise<void>;
    delete(key: string): Promise<void>;
    clear(): Promise<void>;
};
//# sourceMappingURL=DiskCache.d.ts.map