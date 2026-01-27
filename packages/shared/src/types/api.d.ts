import { z } from 'zod';
export interface ApiResponse<T = any> {
    success: boolean;
    data?: T;
    error?: ApiError;
    meta?: {
        timestamp: Date;
        version: string;
        requestId: string;
    };
}
export interface ApiError {
    code: string;
    message: string;
    details?: Record<string, any>;
}
export declare const LoginRequestSchema: z.ZodObject<{
    email: z.ZodString;
    password: z.ZodString;
}, "strip", z.ZodTypeAny, {
    email: string;
    password: string;
}, {
    email: string;
    password: string;
}>;
export declare const RefreshTokenSchema: z.ZodObject<{
    refreshToken: z.ZodString;
}, "strip", z.ZodTypeAny, {
    refreshToken: string;
}, {
    refreshToken: string;
}>;
export interface AuthResponse {
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
    user: {
        id: string;
        email: string;
        plan: string;
    };
}
export interface RateLimitInfo {
    limit: number;
    remaining: number;
    reset: Date;
}
export interface HealthStatus {
    status: 'healthy' | 'degraded' | 'unhealthy';
    version: string;
    uptime: number;
    services: {
        database: boolean;
        cache: boolean;
        queue: boolean;
        ai: Record<string, boolean>;
    };
}
//# sourceMappingURL=api.d.ts.map