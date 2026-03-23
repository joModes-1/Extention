import type { ValidationResult, ValidationIssue } from '../client/ValidationClient.js';

function getLineCol(issue: ValidationIssue): { line: number; column: number } {
  if (issue.range) {
    return { line: issue.range.startLine, column: issue.range.startCol };
  }
  return { line: issue.line || 1, column: issue.column || 1 };
}

export function formatJson(result: ValidationResult): string {
  return JSON.stringify({
    file: result.fileName,
    timestamp: result.timestamp,
    duration: result.duration,
    issueCount: result.issues.length,
    issues: result.issues.map(issue => {
      const { line, column } = getLineCol(issue);
      return {
        severity: issue.severity,
        message: issue.message,
        location: {
          line,
          column,
        },
        ruleId: issue.ruleId,
        source: issue.source,
        fix: issue.fix,
      };
    }),
    metadata: result.metadata,
  }, null, 2);
}
