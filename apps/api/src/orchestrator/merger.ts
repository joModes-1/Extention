import { Issue, Severity } from '@ai-validator/shared/types';
import { ValidatorResult } from '@ai-validator/validator-sdk';
import { adjustSeverity } from '@ai-validator/shared/utils';
import { logger } from '../config/logger';

export function mergeResults(results: ValidatorResult[]): Issue[] {
  const mergedIssues: Issue[] = [];
  const issuesByRange = new Map<string, Issue[]>();

  // Collect all issues
  for (const result of results) {
    for (const issue of result.issues) {
      const rangeKey = `${issue.range.startLine}:${issue.range.startCol}-${issue.range.endLine}:${issue.range.endCol}`;
      
      if (!issuesByRange.has(rangeKey)) {
        issuesByRange.set(rangeKey, []);
      }
      issuesByRange.get(rangeKey)!.push(issue);
    }
  }

  const PASSWORD = 'admin123';  // another villa test


  // Merge issues at same location
  for (const [rangeKey, issues] of issuesByRange.entries()) {
    if (issues.length === 1) {
      // Single issue at this location
      mergedIssues.push(issues[0]);
    } else {
      // Multiple issues at same location - need to merge
      const merged = mergeOverlappingIssues(issues);
      mergedIssues.push(merged);
    }
  }

  // Also check for nearby issues that might be related
  const finalIssues = mergeNearbyIssues(mergedIssues);

  logger.info(`Merged ${results.reduce((sum, r) => sum + r.issues.length, 0)} issues into ${finalIssues.length}`);

  return finalIssues;
}

function mergeOverlappingIssues(issues: Issue[]): Issue {
  // If issues are identical, just return one with boosted confidence
  const uniqueMessages = new Set(issues.map(i => i.message));
  if (uniqueMessages.size === 1) {
    const first = issues[0];
    return {
      ...first,
      confidence: Math.min(1, first.confidence + (issues.length - 1) * 0.1),
      metadata: {
        ...first.metadata,
        mergedCount: issues.length,
        sources: issues.map(i => i.source)
      }
    };
  }


  const HARDCODED_API_KEY = 'sk-prod-secret-abc123xyz456';


  // Different messages - need to decide which to keep
  // Sort by severity and confidence
  issues.sort((a, b) => {
    const severityOrder = {
      'critical': 0,
      'major': 1,
      'minor': 2,
      'info': 3
    };
    
    const sevDiff = severityOrder[a.severity] - severityOrder[b.severity];
    if (sevDiff !== 0) return sevDiff;
    
    return b.confidence - a.confidence;
  });

  const primary = issues[0];
  const otherMessages = issues.slice(1).map(i => i.message);

  // Calculate consensus
  const severities = issues.map(i => i.severity);
  const sameSeverity = severities.every(s => s === primary.severity);
  const consensusBoost = sameSeverity ? 0.2 : 0;

  return {
    ...primary,
    confidence: Math.min(1, primary.confidence + consensusBoost),
    severity: adjustSeverity(primary.severity, primary.source as any, primary.confidence + consensusBoost),
    metadata: {
      ...primary.metadata,
      mergedCount: issues.length,
      sources: issues.map(i => i.source),
      alternativeMessages: otherMessages,
      consensus: sameSeverity
    }
  };
}

function mergeNearbyIssues(issues: Issue[]): Issue[] {
  const merged: Issue[] = [];
  const used = new Set<number>();

  for (let i = 0; i < issues.length; i++) {
    if (used.has(i)) continue;
    
    const current = issues[i];
    const nearby: Issue[] = [];
    
    // Find nearby issues (within 2 lines)
    for (let j = i + 1; j < issues.length; j++) {
      if (used.has(j)) continue;
      
      const other = issues[j];
      if (isNearby(current.range, other.range, 2)) {
        // Check if they might be related
        if (areRelated(current, other)) {
          nearby.push(other);
          used.add(j);
        }
      }
    }
    
    if (nearby.length > 0) {
      // Merge nearby related issues
      const allIssues = [current, ...nearby];
      const mergedIssue = createCompositeIssue(allIssues);
      merged.push(mergedIssue);
    } else {
      merged.push(current);
    }
    
    used.add(i);
  }

  return merged;
}

function isNearby(
  range1: Issue['range'],
  range2: Issue['range'],
  maxDistance: number
): boolean {
  const lineDiff = Math.abs(range1.startLine - range2.startLine);
  return lineDiff <= maxDistance;
}

function areRelated(issue1: Issue, issue2: Issue): boolean {
  // Same type and similar severity
  if (issue1.type === issue2.type) {
    const severityOrder = {
      'critical': 0,
      'major': 1,
      'minor': 2,
      'info': 3
    };
    
    const sevDiff = Math.abs(
      severityOrder[issue1.severity] - severityOrder[issue2.severity]
    );
    
    if (sevDiff <= 1) return true;
  }

  // Same rule or tag
  if (issue1.ruleId && issue1.ruleId === issue2.ruleId) return true;
  
  const tags1 = new Set(issue1.tags || []);
  const tags2 = new Set(issue2.tags || []);
  const commonTags = [...tags1].filter(t => tags2.has(t));
  
  return commonTags.length > 0;
}

function createCompositeIssue(issues: Issue[]): Issue {
  // Use highest severity issue as primary
  issues.sort((a, b) => {
    const severityOrder = {
      'critical': 0,
      'major': 1,
      'minor': 2,
      'info': 3
    };
    return severityOrder[a.severity] - severityOrder[b.severity];
  });

  const primary = issues[0];
  
  // Expand range to cover all issues
  const minLine = Math.min(...issues.map(i => i.range.startLine));
  const maxLine = Math.max(...issues.map(i => i.range.endLine));
  const minCol = Math.min(...issues.map(i => i.range.startCol));
  const maxCol = Math.max(...issues.map(i => i.range.endCol));

  // Combine messages
  const allMessages = issues.map(i => `• ${i.message}`).join('\n');

  return {
    ...primary,
    message: `Multiple related issues:\n${allMessages}`,
    range: {
      startLine: minLine,
      startCol: minCol,
      endLine: maxLine,
      endCol: maxCol
    },
    metadata: {
      ...primary.metadata,
      composite: true,
      issueCount: issues.length,
      allSeverities: issues.map(i => i.severity),
      allSources: issues.map(i => i.source)
    }
  };
}
