import { RedisClientType } from 'redis';
export declare function connectRedis(): Promise<RedisClientType | null>;
export declare function getRedisClient(): Promise<RedisClientType | null>;
export declare function resetRedisConnection(): void;
export declare function closeRedis(): Promise<void>;
//# sourceMappingURL=redis.d.ts.map