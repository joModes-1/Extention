import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import chalk from 'chalk';
import chokidar from 'chokidar';
import { ValidationClient } from '../client/ValidationClient.js';
import { formatTable } from '../formatters/table.js';
import { loadConfig } from '../utils/config.js';

export async function watchCommand(directory: string = '.', options: {
  pattern: string;
  debounce: string;
}) {
  const config = loadConfig();
  const patterns = options.pattern.split(',').map(p => p.trim());
  const debounceMs = parseInt(options.debounce) || config.watchDebounceMs;

  console.log(chalk.blue.bold('\n👁️  Watch Mode\n'));
  console.log(chalk.gray(`Directory: ${path.resolve(directory)}`));
  console.log(chalk.gray(`Patterns: ${patterns.join(', ')}`));
  console.log(chalk.gray(`Debounce: ${debounceMs}ms\n`));

  let timeout: NodeJS.Timeout | null = null;
  let isValidating = false;

  const watcher = chokidar.watch(patterns, {
    cwd: directory,
    ignoreInitial: true,
    ignored: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.git/**',
      '**/*.log',
    ],
  });

  const validateFile = async (filePath: string) => {
    if (isValidating) return;
    isValidating = true;

    const fullPath = path.join(directory, filePath);
    console.log(chalk.gray(`\n[${new Date().toLocaleTimeString()}] Changed: ${filePath}`));

    try {
      const content = fs.readFileSync(fullPath, 'utf-8');
      const client = new ValidationClient();
      const result = await client.validateFile(content, fullPath);

      console.log(formatTable(result));

      const errors = result.issues.filter(i => i.severity === 'error').length;
      const warnings = result.issues.filter(i => i.severity === 'warning').length;

      if (errors === 0 && warnings === 0) {
        console.log(chalk.green('\n✓ No issues\n'));
      } else {
        console.log();
      }
    } catch (error) {
      console.log(chalk.red(`\nError validating ${filePath}: ${error instanceof Error ? error.message : error}\n`));
    } finally {
      isValidating = false;
    }
  };

  watcher.on('change', (filePath) => {
    if (timeout) clearTimeout(timeout);
    timeout = setTimeout(() => validateFile(filePath), debounceMs);
  });

  watcher.on('add', (filePath) => {
    console.log(chalk.gray(`[${new Date().toLocaleTimeString()}] Added: ${filePath}`));
  });

  watcher.on('unlink', (filePath) => {
    console.log(chalk.gray(`[${new Date().toLocaleTimeString()}] Removed: ${filePath}`));
  });

  console.log(chalk.green('Watching for changes... (Press Ctrl+C to stop)\n'));

  // Keep process alive
  process.stdin.resume();
}
