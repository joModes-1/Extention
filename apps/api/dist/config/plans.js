"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PUBLIC_PLANS = exports.PLAN_CONFIG = void 0;
exports.getPlanInfo = getPlanInfo;
exports.getPlanLimits = getPlanLimits;
const types_1 = require("@ai-validator/shared/types");
exports.PLAN_CONFIG = {
    [types_1.UserPlan.FREE]: {
        id: types_1.UserPlan.FREE,
        name: 'Free',
        priceUsd: 0,
        priceLabel: 'Free',
        description: 'Try the validator on your own code with limited monthly validations.',
        features: [
            '100 validations / month',
            'Basic AI reasoning',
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
    [types_1.UserPlan.PRO]: {
        id: types_1.UserPlan.PRO,
        name: 'Pro',
        priceUsd: 8,
        priceLabel: '$8 / month',
        description: 'For developers who want full validator power on real projects.',
        features: [
            '2,000 validations / month',
            'All AI reasoning models',
            'Priority queue',
            'Higher rate limits',
            'Email support'
        ],
        limits: {
            validationsPerMonth: 2_000,
            initialCredits: 1_000_000,
            rpm: 60,
            burst: 120,
            queuePriority: 3,
        },
        cta: 'upgrade'
    },
    [types_1.UserPlan.TEAM]: {
        id: types_1.UserPlan.TEAM,
        name: 'Team',
        priceUsd: null,
        priceLabel: 'Contact us',
        description: 'Shared workspace for small teams.',
        features: [
            '10,000 validations / month',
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
    [types_1.UserPlan.ENTERPRISE]: {
        id: types_1.UserPlan.ENTERPRISE,
        name: 'Enterprise',
        priceUsd: null,
        priceLabel: 'Contact us',
        description: 'Custom limits, dedicated support, and SLAs for large organizations.',
        features: [
            'Unlimited validations',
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
function getPlanInfo(plan) {
    if (plan && exports.PLAN_CONFIG[plan]) {
        return exports.PLAN_CONFIG[plan];
    }
    return exports.PLAN_CONFIG[types_1.UserPlan.FREE];
}
function getPlanLimits(plan) {
    return getPlanInfo(plan).limits;
}
exports.PUBLIC_PLANS = [types_1.UserPlan.FREE, types_1.UserPlan.PRO, types_1.UserPlan.ENTERPRISE];
//# sourceMappingURL=plans.js.map