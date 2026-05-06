import { Response, NextFunction } from 'express';
import { AuthRequest } from './auth';
/**
 * Middleware to check for device fingerprinting and abuse patterns
 */
export declare function abuseProtectionMiddleware(req: AuthRequest, res: Response, next: NextFunction): Promise<void>;
//# sourceMappingURL=abuseProtection.d.ts.map