export declare enum UserRole {
    USER = "user",
    ADMIN = "admin",
    ENTERPRISE = "enterprise"
}
export declare enum UserPlan {
    FREE = "free",
    PRO = "pro",
    TEAM = "team",
    ENTERPRISE = "enterprise"
}
export interface User {
    id: string;
    email: string;
    role: UserRole;
    plan: UserPlan;
    orgId?: string;
    apiKeys?: string[];
    preferences: UserPreferences;
    createdAt: Date;
    updatedAt: Date;
}
export interface UserPreferences {
    privacyMode: 'local-only' | 'third-party-allowed' | 'enterprise';
    modelPreferences?: {
        code?: string;
        text?: string;
        design?: string;
    };
    rules?: Record<string, any>;
    styleProfile?: UserStyleProfile;
    notifications?: {
        email?: boolean;
        inApp?: boolean;
        webhook?: string;
    };
}
export interface UserStyleProfile {
    acceptedRules: string[];
    rejectedRules: string[];
    namingConvention?: 'camelCase' | 'snake_case' | 'PascalCase';
    tonePreference?: string;
    commonPatterns?: string[];
}
export interface Session {
    id: string;
    userId: string;
    deviceInfo?: string;
    ipHash?: string;
    refreshTokenHash?: string;
    expiresAt: Date;
}
export interface Usage {
    userId: string;
    plan: UserPlan;
    quota: {
        total: number;
        used: number;
        resetDate: Date;
    };
    aiCalls?: {
        total: number;
        used: number;
    };
    credits?: number;
}
//# sourceMappingURL=user.d.ts.map