import chalk from 'chalk';
import { Issue } from '../types/shared.js';
import { displaySeverity } from '../client/ValidationClient.js';

const GLYPH: Record<'error' | 'warning' | 'info', string> = {
  error: chalk.red('●'),
  warning: chalk.yellow('●'),
  info: chalk.blue('●'),
};

const LABEL: Record<'error' | 'warning' | 'info', (s: string) => string> = {
  error: (s) => chalk.red.bold(s),
  warning: (s) => chalk.yellow.bold(s),
  info: (s) => chalk.blue.bold(s),
};

function startLine(issue: Issue): number {
  return issue.range?.startLine ?? issue.line ?? 1;
}
function endLine(issue: Issue): number {
  return issue.range?.endLine ?? issue.endLine ?? startLine(issue);
}

/**
 * Render one issue as a chat-style block, reported "below" in the terminal:
 *
 *   ● error  src/auth.ts:42  Missing await on async DB call
 *     trace / explanation …
 *     ─ suggestion ───────────────
 *     - const u = getUser(id)
 *     + const u = await getUser(id)
 */
export function renderIssue(issue: Issue, fileName?: string): string {
  const sev = displaySeverity(issue.severity);
  const file = fileName ?? issue.fileName ?? '';
  const loc = file ? `${file}:${startLine(issue)}` : `line ${startLine(issue)}`;

  const lines: string[] = [];
  lines.push(`  ${GLYPH[sev]} ${LABEL[sev](sev)}  ${chalk.cyan(loc)}  ${issue.message}`);

  const ruleBits: string[] = [];
  if (issue.ruleId) ruleBits.push(issue.ruleId);
  if (issue.source) ruleBits.push(issue.source);
  if (ruleBits.length) lines.push(chalk.gray(`     ${ruleBits.join(' · ')}`));

  const fix = issue.suggestedFix;
  if (fix?.description) lines.push(chalk.gray(`     ${fix.description}`));

  if (fix?.replacement && fix.replacement.trim().length > 0) {
    lines.push(chalk.gray('     ── suggestion ' + '─'.repeat(28)));
    const existing = fix.existingCode ?? '';
    for (const l of existing.split('\n')) {
      if (l.length) lines.push(chalk.red(`     - ${l}`));
    }
    for (const l of fix.replacement.split('\n')) {
      lines.push(chalk.green(`     + ${l}`));
    }
  }

  return lines.join('\n');
}

/** Render all issues for one file with a small header. */
export function renderFileResult(fileName: string, issues: Issue[]): string {
  if (!issues || issues.length === 0) {
    return `  ${chalk.green('✓')} ${chalk.cyan(fileName)} ${chalk.gray('— no issues')}`;
  }
  const out: string[] = [`  ${chalk.bold(fileName)} ${chalk.gray(`— ${issues.length} issue(s)`)}`];
  for (const issue of issues) {
    out.push(renderIssue(issue, fileName));
    out.push('');
  }
  return out.join('\n');
}

export interface SeverityCounts {
  error: number;
  warning: number;
  info: number;
}

export function countSeverities(issues: Issue[]): SeverityCounts {
  const c: SeverityCounts = { error: 0, warning: 0, info: 0 };
  for (const i of issues) c[displaySeverity(i.severity)]++;
  return c;
}

export function renderSummary(counts: SeverityCounts): string {
  const parts: string[] = [];
  parts.push(counts.error ? chalk.red(`${counts.error} error${counts.error === 1 ? '' : 's'}`) : chalk.gray('0 errors'));
  parts.push(counts.warning ? chalk.yellow(`${counts.warning} warning${counts.warning === 1 ? '' : 's'}`) : chalk.gray('0 warnings'));
  parts.push(counts.info ? chalk.blue(`${counts.info} info`) : chalk.gray('0 info'));
  return parts.join(chalk.gray(' · '));
}
