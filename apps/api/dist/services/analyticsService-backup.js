"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.analyticsService = exports.AnalyticsService = void 0;
const logger_1 = require("../config/logger");
/**
 * Analytics Service for AI Validator
 * Provides analytics tracking and reporting capabilities
 */
class AnalyticsService {
    analyticsData = new Map();
    /**
     * Record validation analytics
     */
    async recordValidation(analytics) {
        try {
            const key = `${analytics.userId}_${analytics.projectId}`;
            if (!this.analyticsData.has(key)) {
                this.analyticsData.set(key, []);
            }
            this.analyticsData.get(key).push(analytics);
            logger_1.logger.debug(`Recorded analytics for user ${analytics.userId}, project ${analytics.projectId}`);
        }
        catch (error) {
            logger_1.logger.error('Failed to record validation analytics:', error);
        }
    }
    /**
     * Get aggregated analytics for a user
     */
    async getUserAnalytics(userId, startDate, endDate) {
        try {
            const userAnalytics = [];
            // Collect all analytics for this user
            for (const [key, analytics] of this.analyticsData.entries()) {
                if (key.startsWith(userId + '_')) {
                    userAnalytics.push(...analytics);
                }
            }
            // Filter by date range if provided
            const filtered = userAnalytics.filter(a => {
                if (startDate && a.timestamp < startDate)
                    return false;
                if (endDate && a.timestamp > endDate)
                    return false;
                return true;
            });
            // Calculate aggregated metrics
            const totalValidations = filtered.length;
            const totalIssues = filtered.reduce((sum, a) => sum + a.metrics.totalIssues, 0);
            const totalExecutionTime = filtered.reduce((sum, a) => sum + a.metrics.executionTime, 0);
            const averageExecutionTime = totalValidations > 0 ? totalExecutionTime / totalValidations : 0;
            const cacheHits = filtered.filter(a => a.metrics.cacheHit).length;
            const cacheHitRate = totalValidations > 0 ? cacheHits / totalValidations : 0;
            // Calculate acceptance rate
            let totalFixes = 0;
            let acceptedFixes = 0;
            filtered.forEach(a => {
                a.issues.forEach(issue => {
                    if (issue.fixed) {
                        totalFixes++;
                        if (issue.fixAccepted) {
                            acceptedFixes++;
                        }
                    }
                });
            });
            const acceptanceRate = totalFixes > 0 ? acceptedFixes / totalFixes : 0;
            // Get top recurring issues
            const topIssues = await this.getTopRecurringIssues(userId, 10, startDate, endDate);
            // Get project breakdown
            const projectBreakdown = await this.getProjectBreakdown(userId, startDate, endDate);
            return {
                totalValidations,
                totalIssues,
                averageExecutionTime,
                topIssues,
                projectBreakdown,
                acceptanceRate,
                cacheHitRate
            };
        }
        catch (error) {
            logger_1.logger.error('Failed to get user analytics:', error);
            throw error;
        }
    }
    /**
     * Get project analytics
     */
    async getProjectAnalytics(projectId, startDate, endDate) {
        try {
            const projectAnalytics = [];
            // Collect all analytics for this project
            for (const [key, analytics] of this.analyticsData.entries()) {
                if (key.endsWith('_' + projectId)) {
                    projectAnalytics.push(...analytics);
                }
            }
            // Filter by date range if provided
            const filtered = projectAnalytics.filter(a => {
                if (startDate && a.timestamp < startDate)
                    return false;
                if (endDate && a.timestamp > endDate)
                    return false;
                return true;
            });
            // Calculate project-specific metrics
            const totalValidations = filtered.length;
            const totalIssues = filtered.reduce((sum, a) => sum + a.metrics.totalIssues, 0);
            const languageBreakdown = this.getLanguageBreakdown(filtered);
            const issueTypeBreakdown = this.getIssueTypeBreakdown(filtered);
            return {
                projectId,
                totalValidations,
                totalIssues,
                languageBreakdown,
                issueTypeBreakdown,
                period: { start: startDate, end: endDate }
            };
        }
        catch (error) {
            logger_1.logger.error('Failed to get project analytics:', error);
            throw error;
        }
    }
    /**
     * Get trending data over time
     */
    async getTrendData(period, userId, projectId) {
        try {
            // Implementation would aggregate data by the specified period
            return {
                period,
                userId,
                projectId,
                data: []
            };
        }
        catch (error) {
            logger_1.logger.error('Failed to get trend data:', error);
            throw error;
        }
    }
    /**
     * Get top recurring issues for a user
     */
    async getTopRecurringIssues(userId, limit, startDate, endDate) {
        const issueMap = new Map();
        // Collect all analytics for this user
        for (const [key, analytics] of this.analyticsData.entries()) {
            if (key.startsWith(userId + '_')) {
                analytics.forEach(a => {
                    if (startDate && a.timestamp < startDate)
                        return;
                    if (endDate && a.timestamp > endDate)
                        return;
                    a.issues.forEach(issue => {
                        const key = `${issue.rule}_${issue.severity}`;
                        if (!issueMap.has(key)) {
                            issueMap.set(key, {
                                rule: issue.rule,
                                severity: issue.severity,
                                occurrences: 0,
                                projects: [],
                                firstSeen: a.timestamp,
                                lastSeen: a.timestamp,
                                fixRate: 0,
                                averageConfidence: 0
                            });
                        }
                        const recurring = issueMap.get(key);
                        recurring.occurrences += issue.count;
                        if (!recurring.projects.includes(a.projectId)) {
                            recurring.projects.push(a.projectId);
                        }
                        if (a.timestamp < recurring.firstSeen) {
                            recurring.firstSeen = a.timestamp;
                        }
                        if (a.timestamp > recurring.lastSeen) {
                            recurring.lastSeen = a.timestamp;
                        }
                        if (issue.fixed) {
                            recurring.fixRate = (recurring.fixRate * (recurring.occurrences - 1) + 1) / recurring.occurrences;
                        }
                        if (issue.aiConfidence) {
                            recurring.averageConfidence =
                                (recurring.averageConfidence * (recurring.occurrences - 1) + issue.aiConfidence) / recurring.occurrences;
                        }
                    });
                });
            }
        }
        // Sort by occurrences and return top N
        return Array.from(issueMap.values())
            .sort((a, b) => b.occurrences - a.occurrences)
            .slice(0, limit);
    }
    /**
     * Get project breakdown for a user
     */
    async getProjectBreakdown(userId, startDate, endDate) {
        const breakdown = new Map();
        for (const [key, analytics] of this.analyticsData.entries()) {
            if (key.startsWith(userId + '_')) {
                const projectId = key.substring(userId.length + 1);
                const filtered = analytics.filter(a => {
                    if (startDate && a.timestamp < startDate)
                        return false;
                    if (endDate && a.timestamp > endDate)
                        return false;
                    return true;
                });
                if (filtered.length > 0) {
                    breakdown.set(projectId, {
                        totalValidations: filtered.length,
                        totalIssues: filtered.reduce((sum, a) => sum + a.metrics.totalIssues, 0),
                        averageExecutionTime: filtered.reduce((sum, a) => sum + a.metrics.executionTime, 0) / filtered.length
                    });
                }
            }
        }
        return breakdown;
    }
    /**
     * Get language breakdown from analytics
     */
    getLanguageBreakdown(analytics) {
        const breakdown = new Map();
        analytics.forEach(a => {
            const count = breakdown.get(a.language) || 0;
            breakdown.set(a.language, count + 1);
        });
        return breakdown;
    }
    /**
     * Get issue type breakdown from analytics
     */
    getIssueTypeBreakdown(analytics) {
        const breakdown = new Map();
        analytics.forEach(a => {
            a.issues.forEach(issue => {
                const count = breakdown.get(issue.severity) || 0;
                breakdown.set(issue.severity, count + issue.count);
            });
        });
        return breakdown;
    }
    /**
     * Export analytics data
     */
    async exportAnalytics(format) {
        try {
            if (format === 'json') {
                const data = [];
                for (const analytics of this.analyticsData.values()) {
                    data.push(...analytics);
                }
                return JSON.stringify(data, null, 2);
            }
            else {
                // CSV export implementation
                return 'CSV export not yet implemented';
            }
        }
        catch (error) {
            logger_1.logger.error('Failed to export analytics:', error);
            throw error;
        }
    }
}
exports.AnalyticsService = AnalyticsService;
// Export singleton instance
exports.analyticsService = new AnalyticsService();
//# sourceMappingURL=analyticsService-backup.js.map