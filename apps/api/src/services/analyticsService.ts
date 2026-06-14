import { logger } from '../config/logger';
import { AnalyticsRecord } from '../models/AnalyticsRecord';

// Types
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
    topIssues: Array<{ rule: string; count: number }>;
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
export class AnalyticsService {
  private analyticsData: Map<string, ValidationAnalytics[]> = new Map();

  /**
   * Record validation analytics
   */
  public async recordValidation(analytics: ValidationAnalytics): Promise<void> {
    try {
      const key = `${analytics.userId}_${analytics.projectId}`;
      if (!this.analyticsData.has(key)) this.analyticsData.set(key, []);
      this.analyticsData.get(key)!.push(analytics);

      // AR-03: also persist to MongoDB so data survives process restarts.
      await AnalyticsRecord.create({
        userId:        analytics.userId,
        projectId:     analytics.projectId,
        timestamp:     analytics.timestamp,
        validatorType: analytics.validatorType,
        language:      analytics.language,
        metrics:       analytics.metrics,
        issues:        analytics.issues,
        aiMetrics:     analytics.aiMetrics
      }).catch((err: any) => {
        logger.warn('[Analytics] Failed to persist to MongoDB, in-memory only:', err?.message);
      });
    } catch (error) {
      logger.error('Failed to record validation analytics:', error);
    }
  }

  /**
   * Get aggregated analytics for a user
   */
  public async getUserAnalytics(
    userId: string,
    startDate?: Date,
    endDate?: Date
  ): Promise<{
    totalValidations: number;
    totalIssues: number;
    averageExecutionTime: number;
    topIssues: RecurringIssue[];
    projectBreakdown: Map<string, any>;
    acceptanceRate: number;
    cacheHitRate: number;
  }> {
    try {
      // AR-03: query MongoDB (persisted) first; fall back to in-memory if DB unavailable.
      let filtered: ValidationAnalytics[] = [];
      try {
        const query: Record<string, any> = { userId };
        if (startDate || endDate) {
          query.timestamp = {};
          if (startDate) query.timestamp.$gte = startDate;
          if (endDate)   query.timestamp.$lte = endDate;
        }
        const docs = await AnalyticsRecord.find(query).lean();
        filtered = docs.map(d => ({
          userId: d.userId, projectId: d.projectId,
          timestamp: d.timestamp, validatorType: d.validatorType,
          language: d.language, metrics: d.metrics as any,
          issues: d.issues as any, aiMetrics: d.aiMetrics as any
        }));
      } catch {
        // Fallback to in-memory (e.g. DB not connected during tests)
        const userAnalytics: ValidationAnalytics[] = [];
        for (const [key, analytics] of this.analyticsData.entries()) {
          if (key.startsWith(userId + '_')) userAnalytics.push(...analytics);
        }
        filtered = userAnalytics.filter(a => {
          if (startDate && a.timestamp < startDate) return false;
          if (endDate   && a.timestamp > endDate)   return false;
          return true;
        });
      }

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
    } catch (error) {
      logger.error('Failed to get user analytics:', error);
      throw error;
    }
  }

  /**
   * Get project analytics
   */
  public async getProjectAnalytics(
    projectId: string,
    startDate?: Date,
    endDate?: Date
  ): Promise<any> {
    try {
      const projectAnalytics: ValidationAnalytics[] = [];
      
      // Collect all analytics for this project
      for (const [key, analytics] of this.analyticsData.entries()) {
        if (key.endsWith('_' + projectId)) {
          projectAnalytics.push(...analytics);
        }
      }

      // Filter by date range if provided
      const filtered = projectAnalytics.filter(a => {
        if (startDate && a.timestamp < startDate) return false;
        if (endDate && a.timestamp > endDate) return false;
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
    } catch (error) {
      logger.error('Failed to get project analytics:', error);
      throw error;
    }
  }

  /**
   * Get trending data over time
   */
  public async getTrendData(
    period: 'hourly' | 'daily' | 'weekly' | 'monthly',
    userId?: string,
    projectId?: string
  ): Promise<TrendData> {
    try {
      // Collect relevant records from in-memory store (D-07).
      const allRecords: ValidationAnalytics[] = [];
      for (const [key, records] of this.analyticsData.entries()) {
        if (userId && !key.startsWith(`${userId}_`)) continue;
        if (projectId && !key.endsWith(`_${projectId}`)) continue;
        allRecords.push(...records);
      }

      if (allRecords.length === 0) {
        return { period, userId, projectId, data: [] };
      }

      // Bucket key function based on period
      const bucketKey = (ts: Date): string => {
        const d = new Date(ts);
        if (period === 'hourly')  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}-${d.getHours()}`;
        if (period === 'daily')   return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
        if (period === 'weekly') {
          const jan1 = new Date(d.getFullYear(), 0, 1);
          const week = Math.ceil(((d.getTime() - jan1.getTime()) / 86400000 + jan1.getDay() + 1) / 7);
          return `${d.getFullYear()}-W${week}`;
        }
        return `${d.getFullYear()}-${d.getMonth()}`; // monthly
      };

      const buckets = new Map<string, ValidationAnalytics[]>();
      for (const r of allRecords) {
        const k = bucketKey(r.timestamp);
        const b = buckets.get(k) ?? [];
        b.push(r);
        buckets.set(k, b);
      }

      const data = [...buckets.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, records]) => {
        const totalIssues  = records.reduce((s, r) => s + r.metrics.totalIssues, 0);
        const totalFixed   = records.reduce((s, r) => s + r.issues.filter(i => i.fixed).length, 0);
        const totalIssueCount = records.reduce((s, r) => s + r.issues.length, 0);
        const acceptanceRate = totalIssueCount > 0 ? totalFixed / totalIssueCount : 0;
        const avgConfidence = records.reduce((s, r) => s + (r.aiMetrics?.confidence ?? 0), 0) / records.length;
        const avgExecTime = records.reduce((s, r) => s + r.metrics.executionTime, 0) / records.length;

        const ruleCounts = new Map<string, number>();
        for (const r of records) for (const i of r.issues) ruleCounts.set(i.rule, (ruleCounts.get(i.rule) ?? 0) + i.count);
        const topIssues = [...ruleCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([rule, count]) => ({ rule, count }));

        return {
          timestamp: records[0].timestamp,
          totalValidations: records.length,
          totalIssues,
          averageConfidence: avgConfidence,
          topIssues,
          acceptanceRate,
          averageExecutionTime: avgExecTime
        };
      });

      return { period, userId, projectId, data };
    } catch (error) {
      logger.error('Failed to get trend data:', error);
      throw error;
    }
  }

  /**
   * Get top recurring issues for a user
   */
  private async getTopRecurringIssues(
    userId: string,
    limit: number,
    startDate?: Date,
    endDate?: Date
  ): Promise<RecurringIssue[]> {
    const issueMap = new Map<string, RecurringIssue>();
    
    // Collect all analytics for this user
    for (const [key, analytics] of this.analyticsData.entries()) {
      if (key.startsWith(userId + '_')) {
        analytics.forEach(a => {
          if (startDate && a.timestamp < startDate) return;
          if (endDate && a.timestamp > endDate) return;
          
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
            
            const recurring = issueMap.get(key)!;
            // L-10: Save prevOccurrences BEFORE incrementing — the running average
            // formula needs the old count as the weight for the existing average.
            const prevOccurrences = recurring.occurrences;
            recurring.occurrences += issue.count;
            if (!recurring.projects.includes(a.projectId)) {
              recurring.projects.push(a.projectId);
            }
            if (a.timestamp < recurring.firstSeen) recurring.firstSeen = a.timestamp;
            if (a.timestamp > recurring.lastSeen)  recurring.lastSeen  = a.timestamp;
            if (issue.fixed) {
              recurring.fixRate =
                (recurring.fixRate * prevOccurrences + issue.count) / recurring.occurrences;
            }
            if (issue.aiConfidence) {
              recurring.averageConfidence =
                (recurring.averageConfidence * prevOccurrences + issue.aiConfidence) / recurring.occurrences;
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
  private async getProjectBreakdown(
    userId: string,
    startDate?: Date,
    endDate?: Date
  ): Promise<Map<string, any>> {
    const breakdown = new Map<string, any>();
    
    for (const [key, analytics] of this.analyticsData.entries()) {
      if (key.startsWith(userId + '_')) {
        const projectId = key.substring(userId.length + 1);
        
        const filtered = analytics.filter(a => {
          if (startDate && a.timestamp < startDate) return false;
          if (endDate && a.timestamp > endDate) return false;
          return true;
        });
        
        if (filtered.length > 0) {
          breakdown.set(projectId, {
            totalValidations: filtered.length,
            totalIssues: filtered.reduce((sum, a) => sum + a.metrics.totalIssues, 0),
            averageExecutionTime: 
              filtered.reduce((sum, a) => sum + a.metrics.executionTime, 0) / filtered.length
          });
        }
      }
    }
    
    return breakdown;
  }

  /**
   * Get language breakdown from analytics
   */
  private getLanguageBreakdown(analytics: ValidationAnalytics[]): Map<string, number> {
    const breakdown = new Map<string, number>();
    
    analytics.forEach(a => {
      const count = breakdown.get(a.language) || 0;
      breakdown.set(a.language, count + 1);
    });
    
    return breakdown;
  }

  /**
   * Get issue type breakdown from analytics
   */
  private getIssueTypeBreakdown(analytics: ValidationAnalytics[]): Map<string, number> {
    const breakdown = new Map<string, number>();
    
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
  public async exportAnalytics(format: 'json' | 'csv'): Promise<string> {
    try {
      if (format === 'json') {
        const data: any[] = [];
        for (const analytics of this.analyticsData.values()) {
          data.push(...analytics);
        }
        return JSON.stringify(data, null, 2);
      } else {
        // D-08: Real CSV export (was a hardcoded stub).
        const headers = ['userId','projectId','timestamp','validatorType','language',
                         'totalIssues','errorCount','warningCount','infoCount',
                         'executionTimeMs','cacheHit','aiProvider','aiTokensUsed'];
        const rows: string[] = [headers.join(',')];
        for (const analytics of this.analyticsData.values()) {
          for (const r of analytics) {
            const row = [
              r.userId, r.projectId,
              r.timestamp.toISOString(),
              r.validatorType, r.language,
              r.metrics.totalIssues, r.metrics.errorCount,
              r.metrics.warningCount, r.metrics.infoCount,
              r.metrics.executionTime, r.metrics.cacheHit ? '1' : '0',
              r.aiMetrics?.provider ?? '', r.aiMetrics?.tokensUsed ?? ''
            ].map(v => `"${String(v).replace(/"/g, '""')}"`).join(',');
            rows.push(row);
          }
        }
        return rows.join('\n');
      }
    } catch (error) {
      logger.error('Failed to export analytics:', error);
      throw error;
    }
  }
}

// Export singleton instance
export const analyticsService = new AnalyticsService();
