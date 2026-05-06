export interface ValidationAnalytics {
    userId: string;
    projectId: string;
    timestamp: Date;
    validatorType: string;
    language: string;
    issues: Array<{
        severity: 'error' | 'warning' | 'info';
        rule: string;
        count: number;
        fixed: boolean;
        fixAccepted: boolean;
        aiConfidence?: number;
    }>;
    metrics: {
        totalIssues: number;
        errorCount: number;
        warningCount: number;
        infoCount: number;
        executionTime: number;
        fileSize: number;
        linesAnalyzed: number;
        cacheHit: boolean;
    };
    aiMetrics?: {
        provider: string;
        model: string;
        confidence: number;
        tokensUsed: number;
        cost: number;
    };
}
export interface TrendData {
    period: 'hourly' | 'daily' | 'weekly' | 'monthly';
    projectId?: string;
    userId?: string;
    data: Array<{
        timestamp: Date;
        totalValidations: number;
        totalIssues: number;
        averageConfidence: number;
        topIssues: Array<{
            rule: string;
            count: number;
        }>;
        acceptanceRate: number;
        averageExecutionTime: number;
    }>;
}
export interface RecurringIssue {
    rule: string;
    severity: string;
    occurrences: number;
    projects: string[];
    firstSeen: Date;
    lastSeen: Date;
    fixRate: number;
    averageConfidence: number;
}
/**
 * Analytics Service for AI Validator
 * Provides analytics tracking and reporting capabilities
 */
export declare class AnalyticsService {
    private analyticsData;
    /**
     * Record validation analytics
     */
    recordValidation(analytics: ValidationAnalytics): Promise<void>;
    /**
     * Get aggregated analytics for a user
     */
    getUserAnalytics(userId: string, startDate?: Date, endDate?: Date): Promise<{
        totalValidations: number;
        totalIssues: number;
        averageExecutionTime: number;
        topIssues: RecurringIssue[];
        projectBreakdown: Map<string, any>;
        acceptanceRate: number;
        cacheHitRate: number;
    }>;
    /**
     * Get project analytics
     */
    getProjectAnalytics(projectId: string, startDate?: Date, endDate?: Date): Promise<any>;
    /**
     * Get trending data over time
     */
    getTrendData(period: 'hourly' | 'daily' | 'weekly' | 'monthly', userId?: string, projectId?: string): Promise<TrendData>;
    /**
     * Get top recurring issues for a user
     */
    private getTopRecurringIssues;
    /**
     * Get project breakdown for a user
     */
    private getProjectBreakdown;
    /**
     * Get language breakdown from analytics
     */
    private getLanguageBreakdown;
    /**
     * Get issue type breakdown from analytics
     */
    private getIssueTypeBreakdown;
    /**
     * Export analytics data
     */
    exportAnalytics(format: 'json' | 'csv'): Promise<string>;
}
export declare const analyticsService: AnalyticsService;
//# sourceMappingURL=analyticsService-backup.d.ts.map