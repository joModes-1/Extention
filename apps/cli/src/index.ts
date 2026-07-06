#!/usr/bin/env node

// Quiet the noisy Node deprecation warnings (e.g. DEP0169 url.parse from deps)
// so they don't interleave with the chatbot's output.
(process as any).noDeprecation = true;

import { Command } from 'commander';
import { validateCommand } from './commands/validate.js';
import { chatCommand } from './commands/chat.js';
import { watchCommand } from './commands/watch.js';
import { configCommand } from './commands/config.js';
import { historyCommand } from './commands/history.js';
import { registerMemoryCommands } from './commands/memory.js';
import { registerCacheCommands } from './commands/cache.js';
import { loginCommand, logoutCommand, whoamiCommand } from './commands/login.js';
import { projectCommand } from './commands/project.js';

const program = new Command();

program
  .name('ai-validator')
  .description('Villa AI — AI-powered code reviewer in your terminal')
  .version('1.0.0')
  .option('-v, --verbose', 'verbose output')
  .hook('preAction', (thisCommand) => {
    const globalOpts = thisCommand.opts();
    if (globalOpts.verbose) {
      process.env.AI_VALIDATOR_VERBOSE = 'true';
    }
  });

// ── Interactive assistant (the default experience) ──
program
  .command('chat')
  .alias('ask')
  .description('Start the interactive Villa AI assistant (default)')
  .option('-r, --root <path>', 'Workspace root to operate in (review, fix, validate-full). Defaults to auto-detected project root.')
  .action((opts) => chatCommand({ root: opts.root }));

// ── Auth ──
program
  .command('login')
  .description('Log in with your Villa AI account')
  .option('-e, --email <email>', 'account email')
  .option('-p, --password <password>', 'account password')
  .action(loginCommand);

program
  .command('logout')
  .description('Clear stored credentials')
  .action(logoutCommand);

program
  .command('whoami')
  .description('Show the currently logged-in user')
  .action(whoamiCommand);

// ── One-shot validation ──
program
  .command('validate <file>')
  .description('Validate a single code file')
  .option('-f, --format <format>', 'output format (json|table|plain)', 'table')
  .option('-o, --output <file>', 'output file (default: stdout)')
  .option('--fix', 'request fixes where possible')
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
  .command('watch [directory]')
  .description('Watch files for changes and auto-validate')
  .option('-p, --pattern <pattern>', 'file pattern to watch', '*.ts,*.js')
  .option('-d, --debounce <ms>', 'debounce delay in ms', '500')
  .action(watchCommand);

// ── Config / history ──
program
  .command('config')
  .description('Manage CLI configuration (apiUrl, provider, model, BYOK key, etc.)')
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

registerMemoryCommands(program);
registerCacheCommands(program);

// Running with no command at all → launch the interactive assistant.
if (process.argv.length === 2) {
  chatCommand();
} else {
  program.parse();
}
