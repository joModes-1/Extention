import chalk from 'chalk';
import type { ValidationResult, ValidationIssue } from '../client/ValidationClient.js';

export function formatPlain(result: ValidationResult): string {
  const { issues, fileName } = result;

  if (issues.length === 0) {
    return `${fileName}: No issues found`;
  }

  return issues.map(issue => formatIssue(fileName, issue)).join('\n');
}

function formatIssue(fileName: string, issue: ValidationIssue): string {
  const severityColor = getSeverityColor(issue.severity);
  return `${fileName}:${issue.line}:${issue.column} - ${severityColor(issue.severity)} - ${issue.message} (${issue.ruleId})`;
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
