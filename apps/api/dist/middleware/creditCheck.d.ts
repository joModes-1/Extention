import { Response, NextFunction } from 'express';
import { AuthRequest } from './auth';
/**
 * Credit gate middleware.
 * - BYOK users: skip entirely (they pay their AI provider directly)
 * - Everyone else: check that balance > 0 before allowing the request.
 *   Actual deduction happens AFTER the AI call using the real token count
 *   returned by the API (see CreditService.deductActual).
 */
export declare function checkCreditsMiddleware(req: AuthRequest, res: Response, next: NextFunction): Promise<void>;
declare global {
    namespace Express {
        interface Request {
            isByok?: boolean;
            estimatedCost?: {
                inputTokens: number;
                outputTokens: number;
                userId?: string;
            };
        }
    }
}
//# sourceMappingURL=creditCheck.d.ts.map