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
      '500 credits included',
      'Standard AI models',
      'Disk caching',
      'Community support'
    ],
    limits: {
      validationsPerMonth: 100,
      initialCredits: 1_000_000,
      rpm: 10,
      burst: 20,
      queuePriority: 10,
    },
    cta: 'current'
  },
  [UserPlan.PRO]: {
    id: UserPlan.PRO,
    name: 'Pro',
    priceUsd: 8,
    priceLabel: '$8 / month',
    description: 'For developers who want full validator power on real projects.',
    features: [
      '2,000 credits included',
      'High-end AI reasoning models',
      'Priority queue',
      'Higher rate limits',
      'Email support'
    ],
    limits: {
      validationsPerMonth: 2_000,
      initialCredits: 4_000_000,
      rpm: 60,
      burst: 120,
      queuePriority: 3,
    },
    cta: 'upgrade'
  },
  [UserPlan.TEAM]: {
    id: UserPlan.TEAM,
    name: 'Team',
    priceUsd: 8,
    priceLabel: '$8 / month',
    description: 'One subscription your whole team shares — invite members by email.',
    features: [
      'All Pro features',
      'Up to 5 members on one subscription',
      'Invite by email, members join instantly',
      'Shared team plan and credits',
      'Higher rate limits'
    ],
    limits: {
      validationsPerMonth: 10_000,
      initialCredits: 5_000_000,
      rpm: 120,
      burst: 240,
      queuePriority: 2,
    },
    cta: 'upgrade'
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

// TEAM is now self-serve ($8 shared subscription — see TeamService), so it is listed
// publicly between PRO and ENTERPRISE instead of being hidden behind "contact sales".
export const PUBLIC_PLANS: UserPlan[] = [UserPlan.FREE, UserPlan.PRO, UserPlan.TEAM, UserPlan.ENTERPRISE];
