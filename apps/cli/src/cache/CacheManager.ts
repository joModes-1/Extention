import chalk from 'chalk';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import type { ValidationResult } from '../client/ValidationClient.js';

const CACHE_DIR = path.join(os.homedir(), '.ai-validator');
const HISTORY_FILE = path.join(CACHE_DIR, 'history.json');

interface HistoryEntry {
  timestamp: string;
  fileName: string;
  issueCount: number;
  errorCount: number;
  warningCount: number;
}

export function loadHistory(): HistoryEntry[] {
  try {
    if (fs.existsSync(HISTORY_FILE)) {
      const content = fs.readFileSync(HISTORY_FILE, 'utf-8');
      return JSON.parse(content);
    }
  } catch {
    // Ignore errors
  }
  return [];
}

export function saveToHistory(result: ValidationResult): void {
  try {
    if (!fs.existsSync(CACHE_DIR)) {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
    }

    const history = loadHistory();
    const entry: HistoryEntry = {
      timestamp: result.timestamp ?? new Date().toISOString(),
      fileName: result.fileName ?? 'unknown',
      issueCount: result.issues.length,
      errorCount: result.issues.filter(i => i.severity === 'error').length,
      warningCount: result.issues.filter(i => i.severity === 'warning').length,
    };

    history.unshift(entry);
    // Keep only last 100 entries
    if (history.length > 100) {
      history.length = 100;
    }

    fs.writeFileSync(HISTORY_FILE, JSON.stringify(history, null, 2));
  } catch {
    // Ignore errors
  }
}

export async function historyCommand(options: {
  limit: string;
  file?: string;
}) {
  const history = loadHistory();
  const limit = parseInt(options.limit) || 10;

  if (history.length === 0) {
    console.log(chalk.gray('\nNo validation history found.\n'));
    return;
  }

  let filtered = history;
  if (options.file) {
    filtered = history.filter(h => h.fileName.includes(options.file!));
  }

  console.log(chalk.blue.bold('\n📜 Validation History\n'));
  console.log(`${chalk.bold('Time'.padEnd(20))} ${chalk.bold('File'.padEnd(30))} ${chalk.bold('Issues'.padEnd(10))} ${chalk.bold('Errors'.padEnd(8))} ${chalk.bold('Warnings')}`);
  console.log('─'.repeat(80));

  for (const entry of filtered.slice(0, limit)) {
    const date = new Date(entry.timestamp).toLocaleString();
    const file = entry.fileName.substring(0, 30).padEnd(30);
    const issues = String(entry.issueCount).padEnd(10);
    const errors = chalk.red(String(entry.errorCount).padEnd(8));
    const warnings = chalk.yellow(String(entry.warningCount));

    console.log(`${date.padEnd(20)} ${file} ${issues} ${errors} ${warnings}`);
  }

  console.log();
}
