import type { ValidationResult } from '../client/ValidationClient.js';

export function formatJson(result: ValidationResult): string {
  return JSON.stringify({
    file: result.fileName,
    timestamp: result.timestamp,
    duration: result.duration,
    issueCount: result.issues.length,
    issues: result.issues.map(issue => ({
      severity: issue.severity,
      message: issue.message,
      location: {
        line: issue.line,
        column: issue.column,
      },
      ruleId: issue.ruleId,
      source: issue.source,
      fix: issue.fix,
    })),
    metadata: result.metadata,
  }, null, 2);
}
