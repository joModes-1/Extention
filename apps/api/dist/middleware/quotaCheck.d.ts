import { Response, NextFunction } from 'express';
import { AuthRequest } from './auth';
/**
 * Enforce per-plan monthly validation quota. Must run AFTER `authenticate`.
 * On allow: attaches { count, limit, plan } to req.quotaCheck and consumes one slot.
 * On deny: returns 429 with upgrade hint.
 *
 * BYOK users (own API key stored in ModelProvider) bypass quota entirely —
 * they are billed directly by the AI provider, not by us.
 *
 * Failures are quota-allowed-but-logged so a transient DB issue doesn't lock users out.
 */
export declare function quotaCheckMiddleware(req: AuthRequest, res: Response, next: NextFunction): Promise<void>;
//# sourceMappingURL=quotaCheck.d.ts.map