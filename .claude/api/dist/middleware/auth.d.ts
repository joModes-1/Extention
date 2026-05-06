import { Request, Response, NextFunction } from 'express';
import { UserPlan } from '@ai-validator/shared/types';
export interface AuthRequest extends Request {
    user?: {
        id: string;
        email: string;
        plan: UserPlan;
        orgId?: string;
    };
    apiKey?: string;
}
export declare function authenticate(req: AuthRequest, res: Response, next: NextFunction): Promise<void>;
export declare function requirePlan(requiredPlans: UserPlan[]): (req: AuthRequest, res: Response, next: NextFunction) => void;
export declare function optionalAuth(req: AuthRequest, res: Response, next: NextFunction): void;
//# sourceMappingURL=auth.d.ts.map