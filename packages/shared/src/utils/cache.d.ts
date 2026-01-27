export interface CacheOptions {
    ttl?: number;
    namespace?: string;
    compress?: boolean;
}
export declare class CacheKeyBuilder {
    private components;
    add(component: string | undefined): this;
    build(prefix?: string): string;
}
export declare function getCacheTTL(type: 'default' | 'security' | 'ai' | 'user', config?: {
    [key: string]: number;
}): number;
export declare function shouldCache(privacyMode: string, contentType: string): boolean;
export declare class NearDuplicateDetector {
    private threshold;
    constructor(threshold?: number);
    similarity(hash1: string, hash2: string): number;
    isNearDuplicate(hash1: string, hash2: string): boolean;
}
//# sourceMappingURL=cache.d.ts.map