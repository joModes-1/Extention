export interface BillingPlan {
    id: string;
    name: string;
    price: number;
    features: string[];
    limits: {
        validationsPerMonth: number;
        aiCallsPerMonth: number;
        usersPerTeam: number;
    };
}
export interface Subscription {
    userId: string;
    planId: string;
    status: 'active' | 'inactive' | 'cancelled';
    startDate: Date;
    endDate?: Date;
    billingCycle: 'monthly' | 'annual';
}
export interface Usage {
    userId: string;
    month: string;
    validations: number;
    aiCalls: number;
    costEstimate: number;
}
/**
 * Billing Service for AI Validator
 * Handles subscription management and usage tracking
 */
export declare class BillingService {
    private subscriptions;
    private usage;
    private plans;
    /**
     * Get available billing plans
     */
    getPlans(): BillingPlan[];
    /**
     * Get a specific plan
     */
    getPlan(planId: string): BillingPlan | undefined;
    /**
     * Get user's current subscription
     */
    getUserSubscription(userId: string): Promise<Subscription | null>;
    /**
     * Subscribe user to a plan
     */
    subscribeToPlan(userId: string, planId: string, billingCycle?: 'monthly' | 'annual'): Promise<Subscription>;
    /**
     * Cancel subscription
     */
    cancelSubscription(userId: string): Promise<void>;
    /**
     * Track usage
     */
    trackUsage(userId: string, type: 'validation' | 'aiCall'): Promise<void>;
    /**
     * Get usage statistics
     */
    getUsageStats(userId: string, month?: string): Promise<Usage | null>;
    /**
     * Check if user has exceeded limits
     */
    checkLimits(userId: string, type: 'validation' | 'aiCall'): Promise<boolean>;
    /**
     * Process payment (stub - would integrate with payment provider)
     */
    processPayment(userId: string, amount: number, paymentMethod: any): Promise<boolean>;
    /**
     * Generate invoice (stub)
     */
    generateInvoice(userId: string, month: string): Promise<any>;
}
export declare const billingService: BillingService;
//# sourceMappingURL=billingService.d.ts.map