"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.billingService = exports.BillingService = void 0;
const logger_1 = require("../config/logger");
/**
 * Billing Service for AI Validator
 * Handles subscription management and usage tracking
 */
class BillingService {
    subscriptions = new Map();
    usage = new Map();
    plans = [
        {
            id: 'free',
            name: 'Free',
            price: 0,
            features: ['Basic validation', 'Community support'],
            limits: {
                validationsPerMonth: 1000,
                aiCallsPerMonth: 10,
                usersPerTeam: 1
            }
        },
        {
            id: 'pro',
            name: 'Professional',
            price: 29,
            features: ['Advanced validation', 'AI-powered fixes', 'Priority support'],
            limits: {
                validationsPerMonth: 10000,
                aiCallsPerMonth: 1000,
                usersPerTeam: 5
            }
        },
        {
            id: 'enterprise',
            name: 'Enterprise',
            price: 199,
            features: ['Unlimited validation', 'Custom AI models', 'Dedicated support', 'SLA'],
            limits: {
                validationsPerMonth: -1, // unlimited
                aiCallsPerMonth: -1, // unlimited
                usersPerTeam: -1 // unlimited
            }
        }
    ];
    /**
     * Get available billing plans
     */
    getPlans() {
        return this.plans;
    }
    /**
     * Get a specific plan
     */
    getPlan(planId) {
        return this.plans.find(p => p.id === planId);
    }
    /**
     * Get user's current subscription
     */
    async getUserSubscription(userId) {
        try {
            const subscription = this.subscriptions.get(userId);
            if (!subscription) {
                // Default to free plan
                const freeSub = {
                    userId,
                    planId: 'free',
                    status: 'active',
                    startDate: new Date(),
                    billingCycle: 'monthly'
                };
                this.subscriptions.set(userId, freeSub);
                return freeSub;
            }
            return subscription;
        }
        catch (error) {
            logger_1.logger.error('Failed to get user subscription:', error);
            return null;
        }
    }
    /**
     * Subscribe user to a plan
     */
    async subscribeToPlan(userId, planId, billingCycle = 'monthly') {
        try {
            const plan = this.getPlan(planId);
            if (!plan) {
                throw new Error(`Plan ${planId} not found`);
            }
            const subscription = {
                userId,
                planId,
                status: 'active',
                startDate: new Date(),
                billingCycle
            };
            this.subscriptions.set(userId, subscription);
            logger_1.logger.info(`User ${userId} subscribed to ${planId} plan`);
            return subscription;
        }
        catch (error) {
            logger_1.logger.error('Failed to subscribe to plan:', error);
            throw error;
        }
    }
    /**
     * Cancel subscription
     */
    async cancelSubscription(userId) {
        try {
            const subscription = this.subscriptions.get(userId);
            if (subscription) {
                subscription.status = 'cancelled';
                subscription.endDate = new Date();
                logger_1.logger.info(`Subscription cancelled for user ${userId}`);
            }
        }
        catch (error) {
            logger_1.logger.error('Failed to cancel subscription:', error);
            throw error;
        }
    }
    /**
     * Track usage
     */
    async trackUsage(userId, type) {
        try {
            const month = new Date().toISOString().slice(0, 7); // YYYY-MM
            const key = `${userId}_${month}`;
            let usage = this.usage.get(key);
            if (!usage) {
                usage = {
                    userId,
                    month,
                    validations: 0,
                    aiCalls: 0,
                    costEstimate: 0
                };
                this.usage.set(key, usage);
            }
            if (type === 'validation') {
                usage.validations++;
            }
            else if (type === 'aiCall') {
                usage.aiCalls++;
                usage.costEstimate += 0.01; // Example cost per AI call
            }
        }
        catch (error) {
            logger_1.logger.error('Failed to track usage:', error);
        }
    }
    /**
     * Get usage statistics
     */
    async getUsageStats(userId, month) {
        try {
            const targetMonth = month || new Date().toISOString().slice(0, 7);
            const key = `${userId}_${targetMonth}`;
            return this.usage.get(key) || null;
        }
        catch (error) {
            logger_1.logger.error('Failed to get usage stats:', error);
            return null;
        }
    }
    /**
     * Check if user has exceeded limits
     */
    async checkLimits(userId, type) {
        try {
            const subscription = await this.getUserSubscription(userId);
            if (!subscription)
                return false;
            const plan = this.getPlan(subscription.planId);
            if (!plan)
                return false;
            const usage = await this.getUsageStats(userId);
            if (!usage)
                return true; // No usage yet, within limits
            if (type === 'validation') {
                return plan.limits.validationsPerMonth === -1 ||
                    usage.validations < plan.limits.validationsPerMonth;
            }
            else {
                return plan.limits.aiCallsPerMonth === -1 ||
                    usage.aiCalls < plan.limits.aiCallsPerMonth;
            }
        }
        catch (error) {
            logger_1.logger.error('Failed to check limits:', error);
            return false;
        }
    }
    /**
     * Process payment (stub - would integrate with payment provider)
     */
    async processPayment(userId, amount, paymentMethod) {
        try {
            // This would integrate with Stripe or another payment provider
            logger_1.logger.info(`Processing payment of $${amount} for user ${userId}`);
            return true;
        }
        catch (error) {
            logger_1.logger.error('Failed to process payment:', error);
            return false;
        }
    }
    /**
     * Generate invoice (stub)
     */
    async generateInvoice(userId, month) {
        try {
            const usage = await this.getUsageStats(userId, month);
            const subscription = await this.getUserSubscription(userId);
            if (!usage || !subscription) {
                throw new Error('Unable to generate invoice');
            }
            const plan = this.getPlan(subscription.planId);
            if (!plan) {
                throw new Error('Plan not found');
            }
            return {
                userId,
                month,
                plan: plan.name,
                amount: plan.price,
                usage: {
                    validations: usage.validations,
                    aiCalls: usage.aiCalls
                },
                additionalCharges: usage.costEstimate,
                total: plan.price + usage.costEstimate
            };
        }
        catch (error) {
            logger_1.logger.error('Failed to generate invoice:', error);
            throw error;
        }
    }
}
exports.BillingService = BillingService;
// Export singleton instance
exports.billingService = new BillingService();
//# sourceMappingURL=billingService.js.map