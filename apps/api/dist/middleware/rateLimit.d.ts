import { Response, NextFunction } from 'express';
import { AuthRequest } from './auth';
export interface RateLimitOptions {
    windowMs: number;
    maxRequests: number;
    keyPrefix?: string;
}
/**
 * Create rate limiter middleware
 */
export declare function createRateLimiter(options: RateLimitOptions): (req: AuthRequest, res: Response, next: NextFunction) => Promise<void>;
export declare const freeUserRateLimit: (req: AuthRequest, res: Response, next: NextFunction) => Promise<void>;
export declare const proUserRateLimit: (req: AuthRequest, res: Response, next: NextFunction) => Promise<void>;
export declare const ipRateLimit: (req: AuthRequest, res: Response, next: NextFunction) => Promise<void>;
export declare const globalRateLimit: (req: AuthRequest, res: Response, next: NextFunction) => Promise<void>;
//# sourceMappingURL=rateLimit.d.ts.map