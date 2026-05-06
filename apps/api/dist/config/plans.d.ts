import { UserPlan } from '@ai-validator/shared/types';
export interface PlanLimits {
    validationsPerMonth: number;
    initialCredits: number;
    rpm: number;
    burst: number;
    queuePriority: number;
}
export interface PlanInfo {
    id: UserPlan;
    name: string;
    priceUsd: number | null;
    priceLabel: string;
    description: string;
    features: string[];
    limits: PlanLimits;
    cta: 'current' | 'upgrade' | 'contact';
}
export declare const PLAN_CONFIG: Record<UserPlan, PlanInfo>;
export declare function getPlanInfo(plan: UserPlan | string | undefined): PlanInfo;
export declare function getPlanLimits(plan: UserPlan | string | undefined): PlanLimits;
export declare const PUBLIC_PLANS: UserPlan[];
//# sourceMappingURL=plans.d.ts.map