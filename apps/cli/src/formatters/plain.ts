import chalk from 'chalk';
import type { ValidationResult, ValidationIssue } from '../client/ValidationClient.js';

function getLineCol(issue: ValidationIssue): { line: number; column: number } {
  if (issue.range) {
    return { line: issue.range.startLine, column: issue.range.startCol };
  }
  return { line: issue.line || 1, column: issue.column || 1 };
}

export function formatPlain(result: ValidationResult): string {
  const { issues, fileName } = result;

  if (issues.length === 0) {
    return `${fileName}: No issues found`;
  }

  return issues.map(issue => formatIssue(fileName ?? 'file', issue)).join('\n');
}

function formatIssue(fileName: string, issue: ValidationIssue): string {
  const severityColor = getSeverityColor(issue.severity);
  const { line, column } = getLineCol(issue);
  return `${fileName}:${line}:${column} - ${severityColor(issue.severity)} - ${issue.message || 'No message'} (${issue.ruleId || 'unknown'})`;
}

function getSeverityColor(severity: string): (text: string) => string {
  switch (severity) {
    case 'error':
      return chalk.red;
    case 'warning':
      return chalk.yellow;
    case 'info':
      return chalk.blue;
    case 'hint':
      return chalk.gray;
    default:
      return chalk.white;
  }
}
