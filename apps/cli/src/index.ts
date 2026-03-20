#!/usr/bin/env node

import { Command } from 'commander';
import chalk from 'chalk';
import { validateCommand } from './commands/validate.js';
import { chatCommand } from './commands/chat.js';
import { watchCommand } from './commands/watch.js';
import { configCommand } from './commands/config.js';
import { historyCommand } from './commands/history.js';
import { registerMemoryCommands } from './commands/memory.js';
import { registerCacheCommands } from './commands/cache.js';
import { loadConfig } from './utils/config.js';

import { projectCommand } from './commands/project.js';

const program = new Command();

program
  .name('ai-validator')
  .description('AI-powered code validator CLI')
  .version('1.0.0')
  .option('-v, --verbose', 'verbose output')
  .hook('preAction', (thisCommand) => {
    // Load config before any command runs
    const globalOpts = thisCommand.opts();
    if (globalOpts.verbose) {
      process.env.AI_VALIDATOR_VERBOSE = 'true';
    }
  });

program
  .command('validate <file>')
  .description('Validate a code file')
  .option('-f, --format <format>', 'output format (json|table|plain)', 'table')
  .option('-o, --output <file>', 'output file (default: stdout)')
  .option('--fix', 'auto-fix issues where possible')
  .option('--no-cache', 'skip cache and force re-validation')
  .action(validateCommand);

program
  .command('project <path>')
  .description('Validate an entire project/directory')
  .option('-f, --format <format>', 'output format (json|table|plain)', 'table')
  .option('-o, --output <file>', 'output file (default: stdout)')
  .option('-p, --pattern <pattern>', 'file patterns to include (comma-separated)', '*.ts,*.tsx,*.js,*.jsx')
  .option('-e, --exclude <pattern>', 'patterns to exclude (comma-separated)')
  .option('--no-cache', 'skip cache and force re-validation')
  .action(projectCommand);

program
  .command('chat <file>')
  .description('Chat with AI about code issues')
  .option('-c, --context <lines>', 'context lines around issues', '5')
  .action(chatCommand);

program
  .command('watch [directory]')
  .description('Watch files for changes and auto-validate')
  .option('-p, --pattern <pattern>', 'file pattern to watch', '*.ts,*.js')
  .option('-d, --debounce <ms>', 'debounce delay in ms', '500')
  .action(watchCommand);

program
  .command('config')
  .description('Manage CLI configuration')
  .option('--get <key>', 'get config value')
  .option('--set <key=value>', 'set config value')
  .option('--list', 'list all config')
  .action(configCommand);

program
  .command('history')
  .description('Show validation history')
  .option('-l, --limit <n>', 'number of entries to show', '10')
  .option('-f, --file <path>', 'filter by file path')
  .action(historyCommand);

// Register memory and cache commands
registerMemoryCommands(program);
registerCacheCommands(program);

// Default command (show help if no command provided)
if (process.argv.length === 2) {
  console.log(chalk.blue.bold('\n🤖 AI Validator CLI\n'));
  console.log(chalk.gray('Validate your code with AI-powered insights.\n'));
}

program.parse();
