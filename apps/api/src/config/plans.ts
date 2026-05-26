import { UserPlan } from '@ai-validator/shared/types';

export interface PlanLimits {
  validationsPerMonth: number;     // -1 = unlimited
  initialCredits: number;
  rpm: number;
  burst: number;
  queuePriority: number;            // Agenda priority: lower number = higher priority
}

export interface PlanInfo {
  id: UserPlan;
  name: string;
  priceUsd: number | null;          // null = contact sales
  priceLabel: string;
  description: string;
  features: string[];
  limits: PlanLimits;
  cta: 'current' | 'upgrade' | 'contact';
}

export const PLAN_CONFIG: Record<UserPlan, PlanInfo> = {
  [UserPlan.FREE]: {
    id: UserPlan.FREE,
    name: 'Free',
    priceUsd: 0,
    priceLabel: 'Free',
    description: 'Try the validator on your own code and see what it can do.',
    features: [
      '50 credits included',
      'Standard AI models',
      'Disk caching',
      'Community support'
    ],
    limits: {
      validationsPerMonth: 100,
      initialCredits: 100_000,
      rpm: 10,
      burst: 20,
      queuePriority: 10,
    },
    cta: 'current'
  },
  [UserPlan.PRO]: {
    id: UserPlan.PRO,
    name: 'Pro',
    priceUsd: 500,
    priceLabel: 'UGX 500 / month',
    description: 'For developers who want full validator power on real projects.',
    features: [
      '750 credits included',
      'High-end AI reasoning models',
      'Priority queue',
      'Higher rate limits',
      'Email support'
    ],
    limits: {
      validationsPerMonth: 2_000,
      initialCredits: 1_500_000,
      rpm: 60,
      burst: 120,
      queuePriority: 3,
    },
    cta: 'upgrade'
  },
  [UserPlan.TEAM]: {
    id: UserPlan.TEAM,
    name: 'Team',
    priceUsd: null,
    priceLabel: 'Contact us',
    description: 'Shared workspace for small teams.',
    features: [
      'All Pro features',
      'Team workspace',
      'Higher rate limits'
    ],
    limits: {
      validationsPerMonth: 10_000,
      initialCredits: 5_000_000,
      rpm: 120,
      burst: 240,
      queuePriority: 2,
    },
    cta: 'contact'
  },
  [UserPlan.ENTERPRISE]: {
    id: UserPlan.ENTERPRISE,
    name: 'Enterprise',
    priceUsd: null,
    priceLabel: 'Contact us',
    description: 'Custom limits, dedicated support, and SLAs for large organizations.',
    features: [
      'Unlimited credits',
      'All AI reasoning models',
      'Top queue priority',
      'Custom rate limits',
      'Dedicated support & SLA',
      'On-prem deployment options'
    ],
    limits: {
      validationsPerMonth: -1,
      initialCredits: -1,
      rpm: 500,
      burst: 1000,
      queuePriority: 1,
    },
    cta: 'contact'
  }
};

export function getPlanInfo(plan: UserPlan | string | undefined): PlanInfo {
  if (plan && PLAN_CONFIG[plan as UserPlan]) {
    return PLAN_CONFIG[plan as UserPlan];
  }
  return PLAN_CONFIG[UserPlan.FREE];
}

export function getPlanLimits(plan: UserPlan | string | undefined): PlanLimits {
  return getPlanInfo(plan).limits;
}

export const PUBLIC_PLANS: UserPlan[] = [UserPlan.FREE, UserPlan.PRO, UserPlan.ENTERPRISE];
