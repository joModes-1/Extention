import chalk from 'chalk';
import type { ValidationResult, ValidationIssue } from '../client/ValidationClient.js';

export function formatTable(result: ValidationResult): string {
  const { issues, fileName } = result;

  if (issues.length === 0) {
    return chalk.green(`✓ No issues found in ${fileName}`);
  }

  // Calculate column widths
  const severityWidth = 10;
  const lineWidth = 8;
  const ruleWidth = 20;
  const messageWidth = 50;

  // Header
  let output = '\n';
  output += chalk.bold.blue(`Validation Results: ${fileName}\n`);
  output += '─'.repeat(severityWidth + lineWidth + ruleWidth + messageWidth + 10) + '\n';
  output += `${chalk.bold('Severity').padEnd(severityWidth)} │ ${chalk.bold('Line').padEnd(lineWidth)} │ ${chalk.bold('Rule').padEnd(ruleWidth)} │ ${chalk.bold('Message')}\n`;
  output += '─'.repeat(severityWidth + lineWidth + ruleWidth + messageWidth + 10) + '\n';

  // Issues
  for (const issue of issues) {
    const severity = formatSeverity(issue.severity).padEnd(severityWidth);
    const line = `${issue.line}:${issue.column}`.padEnd(lineWidth);
    const rule = chalk.gray(issue.ruleId.substring(0, ruleWidth - 1).padEnd(ruleWidth));
    const message = issue.message.substring(0, messageWidth - 1);

    output += `${severity} │ ${line} │ ${rule} │ ${message}\n`;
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
