import chalk from 'chalk';
import type { ValidationResult, ValidationIssue } from '../client/ValidationClient.js';

function getLineCol(issue: ValidationIssue): { line: number; column: number } {
  if (issue.range) {
    return { line: issue.range.startLine, column: issue.range.startCol };
  }
  return { line: issue.line || 1, column: issue.column || 1 };
}

export function formatTable(result: ValidationResult): string {
  const { issues, fileName } = result;

  if (issues.length === 0) {
    return chalk.green(`✓ No issues found in ${fileName}`);
  }

  // Calculate column widths
  const severityWidth = 10;
  const lineWidth = 10;
  const ruleWidth = 20;
  const messageWidth = 50;

  // Header
  let output = '\n';
  output += chalk.bold.blue(`Validation Results: ${fileName}\n`);
  output += '─'.repeat(severityWidth + lineWidth + ruleWidth + messageWidth + 10) + '\n';
  output += `${chalk.bold('Severity').padEnd(severityWidth)} │ ${chalk.bold('Line:Col').padEnd(lineWidth)} │ ${chalk.bold('Rule').padEnd(ruleWidth)} │ ${chalk.bold('Message')}\n`;
  output += '─'.repeat(severityWidth + lineWidth + ruleWidth + messageWidth + 10) + '\n';

  // Issues
  for (const issue of issues) {
    const { line, column } = getLineCol(issue);
    const severity = formatSeverity(issue.severity).padEnd(severityWidth);
    const lineCol = `${line}:${column}`.padEnd(lineWidth);
    const rule = chalk.gray((issue.ruleId?.substring(0, ruleWidth - 1) || 'unknown').padEnd(ruleWidth));
    const message = (issue.message?.substring(0, messageWidth - 1) || 'No message');

    output += `${severity} │ ${lineCol} │ ${rule} │ ${message}\n`;
  }

  output += '─'.repeat(severityWidth + lineWidth + ruleWidth + messageWidth + 10) + '\n';

  return output;
}

function formatSeverity(severity: string): string {
  switch (severity) {
    case 'error':
      return chalk.red('● error');
    case 'warning':
      return chalk.yellow('● warning');
    case 'info':
      return chalk.blue('● info');
    case 'hint':
      return chalk.gray('● hint');
    default:
      return chalk.gray('● ' + severity);
  }
}
