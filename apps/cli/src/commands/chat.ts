import * as fs from 'fs';
import * as path from 'path';
import inquirer from 'inquirer';
import chalk from 'chalk';
import ora from 'ora';
import { ValidationClient } from '../client/ValidationClient.js';
import { LocalAIClient } from '../client/LocalAIClient.js';
import { ChatAgent } from '../agent/ChatAgent.js';
import { authManager } from '../auth/AuthManager.js';
import { loadConfig, saveConfig, listConfig } from '../utils/config.js';
import { scanSourceFiles, filterByPatterns, gitChangedFiles, resolvePaths } from '../agent/fileScan.js';
import { renderFileResult, countSeverities, renderSummary, SeverityCounts } from '../ui/render.js';
import { isPlatformUser } from '../client/aiMode.js';
import { ChatPlan, Issue } from '../types/shared.js';
import { loginCommand, logoutCommand, whoamiCommand } from './login.js';

const PROJECT_FILE_CAP = 30;
const INTER_FILE_DELAY_MS = 350; // gentle pacing to avoid provider rate limits

/** In-memory state for the running chat session. */
interface ChatSession {
  /** file → issues from the most recent reviews, so "summary" can recap them. */
  lastReview: Map<string, Issue[]>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function termWidth(): number {
  return Math.min((process.stdout.columns || 72) - 1, 78);
}

/**
 * Interactive chatbot. You type a request in plain language ("review my auth
 * file", "check src/a.ts, src/b.ts", "review the whole project", "review
 * changed files", "summary"); the agent routes it to our validation pipeline
 * and reports the issues below. Slash commands handle auth + settings.
 */
export async function chatCommand() {
  const root = process.cwd();
  const agent = new ChatAgent();
  const client = new ValidationClient();
  const session: ChatSession = { lastReview: new Map() };

  printBanner();

  if (!authManager.hasCredential()) {
    console.log(
      chalk.yellow(
        '\n  You are not logged in. Run /login (or set BYOK with /provider + /key), then ask me to review code.',
      ),
    );
  }

  // Sequential inquirer loop — one prompt at a time. This (vs. an event-driven
  // readline) is what lets slash commands open their OWN prompts (e.g. /login,
  // /models) without two readers fighting over stdin.
  // eslint-disable-next-line no-constant-condition
  while (true) {
    promptFrame();
    let input: string;
    try {
      const ans = await inquirer.prompt([
        { type: 'input', name: 'input', message: chalk.green('❯'), prefix: '' },
      ]);
      input = (ans.input || '').trim();
    } catch {
      break; // Ctrl+C / closed stdin
    }

    if (!input) continue;

    try {
      if (input.startsWith('/')) {
        const keepGoing = await handleSlash(input, session);
        if (!keepGoing) break;
      } else {
        await handleMessage(input, agent, client, root, session);
      }
    } catch (err: any) {
      console.log(chalk.red(`  ✖ ${err?.message || err}`));
    }
  }

  console.log(chalk.gray('\nBye 👋'));
}

function printBanner() {
  const cfg = loadConfig();
  const w = termWidth();
  console.log(chalk.blue('\n╭' + '─'.repeat(w - 1)));
  console.log(chalk.blue('│ ') + chalk.blue.bold('Villa AI') + chalk.gray('  · terminal code reviewer'));
  console.log(chalk.blue('│ ') + chalk.gray(`connected to ${cfg.apiUrl}`));
  if (isPlatformUser()) {
    // Logged in → platform pipeline; the account/backend assigns the model.
    console.log(chalk.blue('│ ') + chalk.gray(`logged in as ${cfg.email ?? 'your account'} · platform model`));
  } else if (cfg.byokApiKey && cfg.provider) {
    console.log(
      chalk.blue('│ ') +
        chalk.gray(`BYOK: ${cfg.provider}${cfg.model ? ` · ${cfg.model}` : ' · no model set (run /models)'}`),
    );
  }
  console.log(chalk.blue('╰' + '─'.repeat(w - 1)));
  console.log(
    chalk.gray('  Ask me to review code — a file, several files, the whole project, or changed files.'),
  );
  console.log(chalk.gray('  Type /help for commands, /exit to quit.'));
}

/** Frame printed above each input so the prompt reads like a box. */
function promptFrame() {
  const w = termWidth();
  const label = ' you ';
  console.log('');
  console.log(chalk.gray('╭─') + chalk.gray.bold(label) + chalk.gray('─'.repeat(Math.max(0, w - label.length - 2))));
}

// ── Intents handled before AI routing ──────────────────────────────────────
function isSummaryIntent(message: string): boolean {
  return /\b(summary|summar(ize|ise)|recap|overview|sum up|wrap up)\b/i.test(message);
}

async function handleMessage(
  message: string,
  agent: ChatAgent,
  client: ValidationClient,
  root: string,
  session: ChatSession,
) {
  if (isSummaryIntent(message)) {
    printSummary(session);
    return;
  }

  const known = scanSourceFiles(root);
  const planSpinner = ora({ text: 'thinking…', color: 'cyan' }).start();
  let plan: ChatPlan;
  try {
    plan = await agent.plan(message, known);
  } finally {
    planSpinner.stop();
  }

  console.log(chalk.cyan(`  ${plan.reply}`));

  const targets = resolveTargets(plan, root, known);
  if (targets.length === 0) {
    if (plan.scope !== 'none') console.log(chalk.yellow('  No matching files found to review.'));
    return;
  }

  if (plan.scope === 'project' && targets.length > PROJECT_FILE_CAP) {
    console.log(
      chalk.yellow(
        `  ${targets.length} files matched — reviewing the first ${PROJECT_FILE_CAP} (name files explicitly to review specific ones).`,
      ),
    );
    targets.length = PROJECT_FILE_CAP;
  }

  console.log('');
  const totals: SeverityCounts = { error: 0, warning: 0, info: 0 };
  let reviewed = 0;

  for (let i = 0; i < targets.length; i++) {
    const rel = targets[i];
    const abs = path.resolve(root, rel);
    const spinner = ora({ text: `reviewing ${rel} (${i + 1}/${targets.length})`, color: 'cyan' }).start();
    try {
      const content = fs.readFileSync(abs, 'utf-8');
      // Always fetch fresh in the chatbot — stale local cache must never make a
      // review look clean when it isn't.
      const result = await client.validateFile(content, rel, { skipCache: true });
      spinner.stop();
      const issues: Issue[] = result.issues ?? [];
      console.log(renderFileResult(rel, issues));
      if (result.metadata?.model || result.metadata?.validatorName) {
        const tag = (result.metadata as any).validatorName || result.metadata?.model;
        console.log(chalk.gray(`     ↳ reviewed by ${tag}`));
      }
      session.lastReview.set(rel, issues);
      const c = countSeverities(issues);
      totals.error += c.error;
      totals.warning += c.warning;
      totals.info += c.info;
      reviewed++;
    } catch (err: any) {
      spinner.fail(chalk.red(`${rel} — ${err?.message || err}`));
    }
    if (i < targets.length - 1) await sleep(INTER_FILE_DELAY_MS);
  }

  if (reviewed > 1) {
    console.log(chalk.bold(`\n  ${reviewed} files reviewed · `) + renderSummary(totals));
  } else if (reviewed === 1) {
    console.log('  ' + renderSummary(totals));
  }
}

function printSummary(session: ChatSession) {
  if (session.lastReview.size === 0) {
    console.log(chalk.yellow('  Nothing reviewed yet — ask me to review a file or the project first.'));
    return;
  }
  const totals: SeverityCounts = { error: 0, warning: 0, info: 0 };
  console.log(chalk.cyan('  Summary of the latest review:\n'));
  for (const [file, issues] of session.lastReview) {
    const c = countSeverities(issues);
    totals.error += c.error;
    totals.warning += c.warning;
    totals.info += c.info;
    console.log(`  ${chalk.bold(file)} — ${renderSummary(c)}`);
    for (const i of issues.slice(0, 5)) {
      const ln = i.range?.startLine ?? i.line ?? '?';
      console.log(chalk.gray(`     • L${ln} ${(i.message || '').slice(0, 90)}`));
    }
    if (issues.length > 5) console.log(chalk.gray(`     … and ${issues.length - 5} more`));
  }
  console.log(chalk.bold('\n  Total · ') + renderSummary(totals));
}

function resolveTargets(plan: ChatPlan, root: string, known: string[]): string[] {
  switch (plan.scope) {
    case 'none':
      return [];
    case 'git-changed':
      return gitChangedFiles(root);
    case 'project':
      return filterByPatterns(known, plan.patterns);
    case 'file':
    case 'files': {
      const { resolved, missing } = resolvePaths(root, plan.paths ?? [], known);
      if (missing.length) console.log(chalk.yellow(`  Couldn't find: ${missing.join(', ')}`));
      return resolved;
    }
    default:
      return [];
  }
}

// ── Model picker ────────────────────────────────────────────────────────────
async function handleModels(filter: string) {
  const cfg = loadConfig();
  if (!cfg.provider || !cfg.byokApiKey) {
    console.log(chalk.yellow('  Set a provider + key first:  /provider openrouter   then   /key <your-key>'));
    return;
  }
  const ai = new LocalAIClient(cfg.provider, cfg.byokApiKey, cfg.model);
  const spinner = ora('fetching models…').start();
  let models: string[] = [];
  try {
    models = await ai.listModels();
    spinner.stop();
  } catch (e: any) {
    spinner.fail(chalk.red(`couldn't list models: ${e?.message || e}`));
    return;
  }

  let list = models;
  if (filter) list = models.filter((m) => m.toLowerCase().includes(filter.toLowerCase()));
  if (list.length === 0) {
    console.log(chalk.yellow(`  No models match "${filter}".`));
    return;
  }
  if (!filter && list.length > 50) {
    console.log(
      chalk.gray(`  ${list.length} models available — narrow it with  /models <search>  (e.g. /models deepseek).`),
    );
    return;
  }

  const { chosen } = await inquirer.prompt([
    {
      type: 'list',
      name: 'chosen',
      message: 'Select a model',
      pageSize: 15,
      loop: false,
      choices: list.slice(0, 200),
    },
  ]);
  saveConfig({ model: chosen });
  console.log(chalk.green(`  model set to ${chosen}`));
}

// ── Slash commands ────────────────────────────────────────────────────────
async function handleSlash(input: string, _session: ChatSession): Promise<boolean> {
  const [cmd, ...rest] = input.slice(1).split(/\s+/);
  const arg = rest.join(' ').trim();

  switch (cmd.toLowerCase()) {
    case 'help':
      printHelp();
      return true;
    case 'exit':
    case 'quit':
    case 'q':
      return false;
    case 'login':
      await loginCommand();
      return true;
    case 'logout':
      logoutCommand();
      return true;
    case 'whoami':
      await whoamiCommand();
      return true;
    case 'config':
      console.log(JSON.stringify(listConfig(), null, 2));
      return true;
    case 'url':
      if (arg) {
        saveConfig({ apiUrl: arg });
        console.log(chalk.green(`  API URL set to ${arg}`));
      } else console.log(chalk.gray(`  current: ${loadConfig().apiUrl}`));
      return true;
    case 'provider':
      if (arg) {
        saveConfig({ provider: arg.toLowerCase() });
        console.log(chalk.green(`  provider set to ${arg.toLowerCase()} (BYOK)`));
      } else console.log(chalk.gray(`  current: ${loadConfig().provider ?? '(none)'}`));
      return true;
    case 'models':
      await handleModels(arg);
      return true;
    case 'model':
      if (arg) {
        saveConfig({ model: arg });
        console.log(chalk.green(`  model set to ${arg}`));
      } else {
        await handleModels(''); // open the picker
      }
      return true;
    case 'key': // BYOK provider key
      if (arg) {
        saveConfig({ byokApiKey: arg });
        console.log(chalk.green('  BYOK key saved. Reviews will use your provider directly.'));
      } else console.log(chalk.yellow('  usage: /key <your-provider-api-key>'));
      return true;
    case 'apikey': // backend API key
      if (arg) {
        saveConfig({ apiKey: arg });
        console.log(chalk.green('  backend API key saved.'));
      } else console.log(chalk.yellow('  usage: /apikey <backend-api-key>'));
      return true;
    case 'clear':
      console.clear();
      return true;
    default:
      console.log(chalk.yellow(`  Unknown command: /${cmd}. Type /help.`));
      return true;
  }
}

function printHelp() {
  console.log(`
  ${chalk.bold('Ask me things like:')}
    review src/auth.ts
    check src/a.ts, src/b.ts
    review the whole project
    review my changed files
    summary

  ${chalk.bold('Commands:')}
    /login            log in with email + password
    /logout           clear credentials
    /whoami           show current user / plan
    /config           show current settings (secrets masked)
    /url <url>        set the backend API URL
    /apikey <key>     set a backend API key (instead of login)
    /provider <name>  set BYOK provider (openrouter|openai|anthropic)
    /models [search]  pick a model from your provider's list
    /model <name>     set a model directly (or /model to open the picker)
    /key <key>        set your BYOK provider key (reviews bypass the backend)
    /clear            clear the screen
    /exit             quit
`);
}
