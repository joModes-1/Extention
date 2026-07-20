import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawn } from 'child_process';
import inquirer from 'inquirer';
import chalk from 'chalk';
import ora from 'ora';
import { ValidationClient } from '../client/ValidationClient.js';
import { LocalAIClient } from '../client/LocalAIClient.js';
import { ChatAgent } from '../agent/ChatAgent.js';
import { ClineChatSession, resolveClineLauncher } from '../agent/ClineChatSession.js';
import { authManager } from '../auth/AuthManager.js';
import { loadConfig, saveConfig, listConfig } from '../utils/config.js';
import { scanSourceFiles, filterByPatterns, gitChangedFiles, resolvePaths } from '../agent/fileScan.js';
import { renderFileResult, countSeverities, renderSummary, SeverityCounts } from '../ui/render.js';
import { isPlatformUser } from '../client/aiMode.js';
import { ChatPlan, Issue } from '../types/shared.js';
import { loginCommand, logoutCommand, whoamiCommand } from './login.js';

const PROJECT_FILE_CAP = 30;
const INTER_FILE_DELAY_MS = 350; // gentle pacing to avoid provider rate limits

async function fetchCreditBalance(): Promise<number | null> {
  try {
    const cfg = loadConfig();
    const headers = await authManager.authHeaders();
    const res = await fetch(`${cfg.apiUrl}/api/v1/usage/credits`, { headers: headers as Record<string, string> });
    if (!res.ok) return null;
    const data: any = await res.json();
    const bal = data?.data?.creditBalance ?? data?.data?.remaining;
    return typeof bal === 'number' ? Math.floor(bal) : null;
  } catch {
    return null;
  }
}

/** In-memory state for the running chat session. */
interface ChatSession {
  /** file → issues from the most recent reviews, so "summary" can recap them. */
  lastReview: Map<string, Issue[]>;
  /**
   * The persistent Cline brain behind the chatbot. Conversational/reasoning
   * messages go here; after review/fix commands we feed it a summary so it
   * stays in sync (Option A). Lazily created on first need.
   */
  cline?: ClineChatSession;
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
/**
 * Find the project root to use as the workspace: walk up from cwd to the nearest
 * folder containing a `.git`, `pnpm-workspace.yaml`, or `turbo.json` (monorepo
 * root markers). This way, launching the CLI from a subfolder (e.g. apps/cli)
 * still lets review + Cline see the WHOLE project, not just that subfolder.
 * Falls back to cwd if no marker is found.
 */
function findProjectRoot(start: string): string {
  let dir = start;
  for (let i = 0; i < 8; i++) {
    for (const marker of ['.git', 'pnpm-workspace.yaml', 'turbo.json']) {
      if (fs.existsSync(path.join(dir, marker))) return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return start;
}

/**
 * Resolve the workspace root for this session.
 *  - explicit `--root <path>` (absolute, or relative to cwd) wins, if it exists;
 *  - otherwise auto-detect the project root by walking up for repo markers.
 */
function resolveWorkspaceRoot(explicit?: string): string {
  if (explicit) {
    const abs = path.resolve(process.cwd(), explicit);
    if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) return abs;
    console.log(chalk.yellow(`  --root "${explicit}" not found; falling back to auto-detected project root.`));
  }
  return findProjectRoot(process.cwd());
}

export async function chatCommand(opts: { root?: string } = {}) {
  const root = resolveWorkspaceRoot(opts.root);
  const agent = new ChatAgent();
  const client = new ValidationClient();
  const session: ChatSession = { lastReview: new Map() };

  printBanner(root);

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
        const keepGoing = await handleSlash(input, session, root);
        if (!keepGoing) break;
      } else {
        // Block message sending if not authenticated (no platform login and no BYOK key).
        if (!authManager.hasCredential()) {
          const w = termWidth();
          console.log('');
          console.log(chalk.red('  ╭' + '─'.repeat(w - 3)));
          console.log(chalk.red('  │') + chalk.red.bold('  Not logged in'));
          console.log(chalk.red('  │') + chalk.gray('  Messages cannot be sent without an account.'));
          console.log(chalk.red('  │') + chalk.gray('  Run  /login  to sign in to your Villa Code account.'));
          console.log(chalk.red('  │') + chalk.gray('  Or set a BYOK key:  /provider openrouter  then  /key <key>'));
          console.log(chalk.red('  ╰' + '─'.repeat(w - 3)));
          continue;
        }
        await handleMessage(input, agent, client, root, session);
      }
    } catch (err: any) {
      console.log(chalk.red(`  ✖ ${err?.message || err}`));
    }
  }

  console.log(chalk.gray('\nBye 👋'));
}

function printBanner(root: string) {
  const cfg = loadConfig();
  const w = termWidth();
  console.log(chalk.blue('\n╭' + '─'.repeat(w - 1)));
  console.log(chalk.blue('│ ') + chalk.blue.bold('Villa AI') + chalk.gray('  · terminal code reviewer'));
  console.log(chalk.blue('│ ') + chalk.gray(`connected to ${cfg.apiUrl}`));
  console.log(chalk.blue('│ ') + chalk.gray(`workspace: ${root}`));
  if (isPlatformUser()) {
    // Logged in → platform pipeline; the account/backend assigns the model.
    console.log(chalk.blue('│ ') + chalk.gray(`logged in as ${cfg.email ?? 'your account'} · platform model`));
    // Fetch and show credit balance from the API (non-blocking).
    fetchCreditBalance().then((bal) => {
      if (bal !== null) {
        console.log(chalk.blue('│ ') + chalk.gray(`credits: ${bal} remaining`));
      }
    }).catch(() => {/* ignore */});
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

function isFixIntent(message: string): boolean {
  // "fix it", "fix the issues", "apply fixes", "autofix", "fix src/auth.ts"
  return /\b(fix|autofix|auto-fix|apply (the )?fix(es)?|resolve (the )?issues?)\b/i.test(message);
}

/**
 * Detect a FULL-VALIDATION / documentation-scan request — "full validation",
 * "validate-full", "full scan", "reverse scan", "document the project". This is
 * the heavy Cline-driven reverse-scan, NOT the per-file review. Checked BEFORE
 * review intent because it also contains the words "validate"/"scan".
 */
function isFullValidationIntent(message: string): boolean {
  return /\b(validate[\s-]?full|full[\s-]?validation|full[\s-]?scan|reverse[\s-]?scan|document(ation)?\s+(the|this|my)?\s*(project|repo|codebase|system))\b/i.test(
    message,
  );
}

/** Pull a folder path out of a full-validation request, if one is named. */
function extractValidationTarget(message: string, root: string): string | undefined {
  for (const tok of extractPathTokens(message)) {
    const abs = path.resolve(root, tok);
    if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) return abs;
  }
  return undefined;
}

/**
 * Detect a REVIEW request — explicit ("review X", "check Y", "validate Z",
 * "scan", "look at", "analyze") or natural ("can you review the tests"). These
 * must ALWAYS run the real validation pipeline, never leak to Cline-chat (which
 * would just describe files and hallucinate findings).
 */
function isReviewIntent(message: string): boolean {
  return /\b(review|validate|check|scan|analyz|audit|inspect|look (at|over)|go (over|through))\b/i.test(
    message,
  );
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

  // Full-validation intent FIRST — it contains "validate"/"scan" which would
  // otherwise be caught by the per-file review intent below.
  if (isFullValidationIntent(message)) {
    const target = extractValidationTarget(message, root) ?? root;
    await runFullValidation(target);
    return;
  }

  if (isFixIntent(message)) {
    // Natural-language fix: "fix it", "fix src/auth.ts", "apply the fixes".
    const target = extractFixTarget(message);
    await runFix(session, root, target);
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

  if (typeof plan.creditBalance === 'number') {
    console.log(chalk.gray(`  ◈ credits remaining: ${plan.creditBalance}`));
  }

  let targets = resolveTargets(plan, root, known);
  const reviewIntent = isReviewIntent(message);

  // Planner fallback: if it resolved nothing but the user clearly mentioned a
  // real file or folder (e.g. "review 2 files in temp-test", or a full path),
  // resolve those paths directly. The weak planner often misses these.
  if (targets.length === 0 && reviewIntent) {
    const direct = extractPathTokens(message);
    if (direct.length > 0) {
      const { resolved, missing } = resolvePaths(root, direct, known);
      if (resolved.length > 0) targets = applyCount(resolved, message);
      else if (missing.length > 0) {
        console.log(chalk.yellow(`  Couldn't find: ${missing.join(', ')}`));
      }
    }
  }

  if (targets.length === 0) {
    // Review was clearly requested but we couldn't resolve which files → DO NOT
    // leak to Cline-chat (it would just describe files / hallucinate). Keep it
    // on the pipeline path and ask the user to name the files.
    if (reviewIntent) {
      console.log(chalk.cyan(`  ${plan.reply}`));
      console.log(
        chalk.yellow(
          '  Which file(s)? Name them, e.g.  review temp-test/foo.js  (or "review the whole project").',
        ),
      );
      return;
    }
    // Not a review request → conversational / reasoning message ("explain issue
    // 3", "what does this do"). Route to the Cline brain (synced with reviews).
    await chatWithCline(message, root, session);
    return;
  }

  console.log(chalk.cyan(`  ${plan.reply}`));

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

  // Option A sync: tell the Cline brain what the review found, so later
  // "explain issue 3" / "why is that a bug" works with full context.
  if (reviewed > 0) {
    await syncReviewToCline(session, root);
  }
}

/** Get (or lazily create) the persistent Cline brain for this chat session. */
function getCline(session: ChatSession, root: string): ClineChatSession {
  if (!session.cline) session.cline = new ClineChatSession(root);
  return session.cline;
}

/**
 * Build a compact, numbered summary of the latest review and feed it to Cline
 * silently, so the user can reason about "issue 3" etc. afterward.
 */
async function syncReviewToCline(session: ChatSession, root: string): Promise<void> {
  if (session.lastReview.size === 0) return;
  const lines: string[] = ['A code review just ran. Findings (numbered for reference):'];
  let n = 1;
  for (const [file, issues] of session.lastReview) {
    for (const issue of issues) {
      const ln = issue.range?.startLine ?? issue.line ?? '?';
      const sev = issue.severity ? `[${issue.severity}] ` : '';
      lines.push(`  ${n}. ${file}:${ln} — ${sev}${(issue.message || '').trim()}`);
      n++;
    }
  }
  if (n === 1) {
    lines.push('  (no issues found — the reviewed files are clean)');
  }
  const cline = getCline(session, root);
  const spinner = ora({ text: 'syncing context…', color: 'gray' as any }).start();
  try {
    await cline.note(lines.join('\n'));
  } finally {
    spinner.stop();
  }
}

/** Send a conversational message to the Cline brain and print its reply. */
async function chatWithCline(message: string, root: string, session: ChatSession): Promise<void> {
  const cline = getCline(session, root);
  const spinner = ora({ text: 'thinking…', color: 'cyan' }).start();
  let reply: string;
  try {
    reply = await cline.send(message);
  } finally {
    spinner.stop();
  }
  console.log(chalk.cyan(`  ${reply.split('\n').join('\n  ')}`));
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

// ── Autofix ─────────────────────────────────────────────────────────────────

/** Pull a file path out of a "fix <file>" message, if present. */
function extractFixTarget(message: string): string | undefined {
  const tokens = message
    .split(/[\s,]+/)
    .map((t) => t.replace(/^["'`]|["'`:]$/g, '').trim())
    .filter(Boolean);
  const pathLike = tokens.find((t) => /\.[a-z]{1,5}$/i.test(t) || t.includes('/') || t.includes('\\'));
  return pathLike;
}

// Common English/command words that look like bare tokens but are never paths.
// Without this stop-list, the bare-word branch below would treat "review",
// "files", "the", etc. as candidate folder names and resolvePaths could expand
// an incidental word into a file set.
const PATH_STOPWORDS = new Set([
  'review', 'check', 'validate', 'scan', 'analyze', 'analyse', 'audit', 'inspect',
  'fix', 'look', 'at', 'over', 'go', 'through', 'the', 'a', 'an', 'in', 'on', 'of',
  'from', 'there', 'here', 'this', 'that', 'these', 'those', 'file', 'files', 'folder',
  'directory', 'dir', 'all', 'any', 'some', 'my', 'your', 'and', 'or', 'please',
  'whole', 'project', 'code', 'them', 'it', 'choose', 'choice', 'pick',
]);

/**
 * Pull file/folder path tokens out of a free-form message. Catches:
 *  - things that look like a file ("foo.js"), a path ("a/b.ts", "C:\x\y"),
 *  - bare folder names that appear as words ("temp-test") — but NOT common
 *    English/command words (stop-list), so "review the files" yields nothing.
 * Returned tokens are fed to resolvePaths(), which expands folders to files.
 */
function extractPathTokens(message: string): string[] {
  const tokens = message
    .split(/[\s,]+/)
    .map((t) => t.replace(/^["'`]|["'`:]$/g, '').trim())
    .filter(Boolean);
  return tokens.filter((t) => {
    if (/\.[a-z]{1,5}$/i.test(t)) return true; // file.ext
    if (t.includes('/') || t.includes('\\')) return true; // any path
    // A plain word that might be a folder name — but only if it's not a stop
    // word and is "distinctive" (has a dash/dot, or is long enough to be a name).
    const lower = t.toLowerCase();
    if (PATH_STOPWORDS.has(lower)) return false;
    return /[.-]/.test(t) || t.length >= 4;
  });
}

/**
 * If the user said "review 2 files in …", cap the resolved list to that count.
 * No number mentioned → return all.
 */
function applyCount(files: string[], message: string): string[] {
  const m = message.match(/\b(\d{1,2})\s+files?\b/i);
  if (m) {
    const n = parseInt(m[1], 10);
    if (n > 0 && n < files.length) return files.slice(0, n);
  }
  return files;
}

/**
 * Build a single, clear fix instruction from the reviewed findings.
 *
 * We hand the full list of issues to the real Cline agent and let IT read the
 * files, understand the surrounding code, and apply surgical edits. This is the
 * same prompt-from-findings idea the old autofix bridge used — but routed to the
 * full Cline agent (smarter, reads all code, self-corrects, edits in place with
 * replace_in_file) instead of the weak single-shot headless bridge.
 */
function buildFixPrompt(work: Array<{ file: string; issue: Issue }>): string {
  // Group issues by file so the instruction reads cleanly.
  const byFile = new Map<string, Issue[]>();
  for (const { file, issue } of work) {
    if (!byFile.has(file)) byFile.set(file, []);
    byFile.get(file)!.push(issue);
  }

  const lines: string[] = [];
  lines.push(
    'A code review found the issues below. Fix each one with a MINIMAL, targeted edit ' +
      '(use replace_in_file / surgical SEARCH-REPLACE — do NOT rewrite whole files). ' +
      'Read each file first to get exact context, preserve all unrelated code, then fix. ' +
      'When all issues are addressed, call attempt_completion.',
  );
  lines.push('');

  for (const [file, issues] of byFile) {
    lines.push(`File: ${file}`);
    for (const issue of issues) {
      const ln = issue.range?.startLine ?? issue.line ?? '?';
      const sev = issue.severity ? `[${issue.severity}] ` : '';
      lines.push(`  - line ${ln}: ${sev}${(issue.message || '').trim()}`);
      const fix = issue.suggestedFix?.description;
      if (fix) lines.push(`    suggested fix: ${fix.trim()}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

async function runFix(session: ChatSession, root: string, target?: string) {
  if (session.lastReview.size === 0) {
    console.log(chalk.yellow('  Nothing to fix yet — ask me to review a file or the project first.'));
    return;
  }

  // Build the work list: [file, issue] pairs, optionally filtered to one file.
  const work: Array<{ file: string; issue: Issue }> = [];
  for (const [file, issues] of session.lastReview) {
    if (target && !file.endsWith(target) && file !== target) continue;
    for (const issue of issues) work.push({ file, issue });
  }

  if (work.length === 0) {
    console.log(
      chalk.yellow(
        target
          ? `  No reviewed issues found for "${target}". Review it first, then fix.`
          : '  No issues to fix in the last review.',
      ),
    );
    return;
  }

  const fileCount = new Set(work.map((w) => w.file)).size;
  console.log(
    chalk.cyan(
      `\n  Fixing ${work.length} issue${work.length > 1 ? 's' : ''} across ${fileCount} file${fileCount > 1 ? 's' : ''} with the full Cline agent…`,
    ),
  );

  // Hand the findings to real Cline as a fix task. Cline reads the files,
  // understands the code, and edits in place — far more reliable than the
  // per-issue headless bridge that used to run here.
  const prompt = buildFixPrompt(work);
  await runCline(root, prompt);

  console.log(chalk.gray('\n  Review the changes with `git diff`, then re-run a review to confirm the issues are gone.'));

  // Option A sync: tell the chat brain a fix pass just ran on these files.
  const files = [...new Set(work.map((w) => w.file))].join(', ');
  await getCline(session, root).note(`A fix pass just ran on: ${files}. The user may ask about the changes.`);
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
/**
 * Hand control to the REAL, full Cline CLI as an interactive subprocess.
 *
 * This is NOT our autofix bridge — it launches the genuine `cline` agent
 * (the global binary built from cline-main) with full tool access, plan/act
 * modes, MCP, the works. We inherit stdio so the user talks to Cline directly
 * in this same terminal; when Cline exits, control returns to our chat loop.
 *
 * `/cline`          → open Cline interactively in the current project
 * `/cline <task>`   → start Cline with an initial task prompt
 */
// Windows caps a whole command line near 32 KB; large prompts (e.g. the 33 KB
// master scan prompt) overflow it → "spawn ENAMETOOLONG". Above this size we
// drop the prompt into a temp file and pass Cline a short pointer instead.
const MAX_INLINE_PROMPT = 7000;

async function runCline(root: string, task?: string): Promise<void> {
  const { command, prefixArgs, useShell, how } = resolveClineLauncher();

  // If the task is too long to be a CLI argument, write it to a temp file and
  // tell Cline to read+follow it. We write into the OS temp dir (NOT the
  // workspace) so it never shows up in the user's VS Code explorer or risks
  // being committed. Cline is sandboxed to its workspace for relative paths, but
  // it CAN read an ABSOLUTE path we explicitly point it at — so we pass the full
  // temp path. Keeps us under the Windows ~32 KB command-line limit.
  let effectiveTask = task;
  let promptFile: string | undefined;
  if (task && task.length > MAX_INLINE_PROMPT) {
    try {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'villa-task-'));
      promptFile = path.join(dir, 'task.md');
      fs.writeFileSync(promptFile, task, 'utf-8');
      const absForPrompt = promptFile.replace(/\\/g, '/');
      effectiveTask =
        `Read the file at the absolute path "${absForPrompt}" and follow ALL the instructions in it exactly. ` +
        `It contains your full task. Do not look for it in the workspace — use that exact absolute path.`;
    } catch {
      // If we can't write the temp file, fall back to the inline task (may fail
      // on Windows for very large prompts, but better than silently doing nothing).
      effectiveTask = task;
      promptFile = undefined;
    }
  }

  // The Cline CLI takes the prompt as a positional argument (not a subcommand).
  // Always pin the working directory to our project root so Cline edits the
  // right tree regardless of where it was launched from.
  const args = [...prefixArgs, '--cwd', root, ...(effectiveTask ? [effectiveTask] : [])];

  console.log('');
  console.log(chalk.magenta('  ⟶ launching the full Cline agent…'));
  console.log(chalk.gray('    (full tools · plan/act · MCP — type your task to Cline; exit Cline to return here)'));
  console.log(chalk.gray(`    via: ${how}`));
  if (promptFile) console.log(chalk.gray(`    task: ${task!.length} chars via temp file (outside workspace)`));
  console.log('');

  const cleanup = () => {
    if (promptFile) {
      try {
        // Remove the whole temp dir we created (mkdtempSync), not just the file.
        fs.rmSync(path.dirname(promptFile), { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
  };

  await new Promise<void>((resolve) => {
    let child;
    try {
      child = spawn(command, args, {
        cwd: root,
        stdio: 'inherit', // Cline owns the terminal while it runs
        shell: useShell, // only needed for the PATH-shim fallback on Windows
      });
    } catch (err: any) {
      console.log(chalk.red(`  ✖ Could not launch Cline: ${err?.message || err}`));
      console.log(chalk.gray('    Is it installed? Try: npm i -g cline'));
      cleanup();
      resolve();
      return;
    }

    child.on('error', (err: any) => {
      if (err?.code === 'ENOENT') {
        console.log(chalk.red('  ✖ `cline` not found.'));
        console.log(chalk.gray('    Install the Cline CLI globally:  npm i -g cline'));
      } else {
        console.log(chalk.red(`  ✖ Cline error: ${err?.message || err}`));
      }
      cleanup();
      resolve();
    });

    child.on('close', (code: number | null) => {
      console.log('');
      console.log(chalk.magenta(`  ⟵ back in Villa Code${code ? chalk.gray(` (engine exited ${code})`) : ''}`));
      cleanup();
      resolve();
    });
  });
}

// ── Full system validation (reverse-scan + documentation) ───────────────────

/**
 * Locate the docs-system framework folder that holds the master scan prompt and
 * the doc templates. Checks the known location first, then a few fallbacks so
 * the command keeps working if the folder is moved.
 */
function findDocsSystem(root: string): string | null {
  // The framework can live under `root`, OR — when `root` is a small scoped
  // workspace (e.g. test-full-repo) — under a parent monorepo. Walk up so the
  // master scan prompt + templates are found regardless of workspace scope.
  let dir = root;
  for (let i = 0; i < 8; i++) {
    const candidates = [
      path.join(dir, 'system-validation', 'docs-system'),
      path.join(dir, 'docs-system'),
    ];
    for (const c of candidates) {
      if (fs.existsSync(path.join(c, 'reverse-scan', '01-master-scan-prompt.md'))) return c;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/**
 * Extract the prompt body between the BEGIN/END PROMPT markers.
 *
 * The file's own intro text MENTIONS the markers inside backticks
 * (e.g. "between the `=== BEGIN PROMPT ===` and ... markers"), so a naive
 * indexOf matches that mention instead of the real marker. We anchor on the
 * markers appearing alone on their own line.
 */
function extractScanPrompt(masterFile: string): string {
  const raw = fs.readFileSync(masterFile, 'utf-8');
  const beginRe = /^===\s*BEGIN PROMPT\s*===\s*$/m;
  const endRe = /^===\s*END PROMPT\s*===\s*$/m;
  const bm = beginRe.exec(raw);
  const em = endRe.exec(raw);
  if (bm && em && em.index > bm.index) {
    return raw.slice(bm.index + bm[0].length, em.index).trim();
  }
  return raw.trim(); // fall back to the whole file if markers are missing
}

/**
 * Run the FULL system validation: feed Cline the master reverse-scan prompt and
 * let it read the whole project, produce the discovery docs, and reconstruct the
 * project-docs + codex-handoff packs under scan-results/.
 *
 * This is the third Cline job (alongside chat and autofix). It uses the same
 * Cline engine, just driven by a different master prompt — the one stored in
 * system-validation/docs-system/reverse-scan/01-master-scan-prompt.md.
 *
 * The docs-system framework lives under system-validation/, but the master
 * prompt references paths like `docs-system/...` relative to the cwd. So we tell
 * Cline explicitly where the framework is and where to write results.
 */
/**
 * Parse `/validate-full` args and run the scan. The arg may be:
 *   ""                      → scan the whole current workspace
 *   "<path>"                → scan only that folder (absolute or relative to root)
 *   "<path> <slug>"         → scan that folder, write to scan-results/<slug>/
 *   "<slug>"                → (no such folder) treat as a slug for the workspace scan
 */
async function runFullValidationCommand(root: string, arg: string): Promise<void> {
  const parts = (arg || '').trim().split(/\s+/).filter(Boolean);
  let target = root;
  let slug: string | undefined;

  if (parts.length > 0) {
    const first = parts[0];
    const abs = path.resolve(root, first);
    if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) {
      // First token is a real folder → scope the scan to it.
      target = abs;
      slug = parts[1]; // optional slug after the path
    } else {
      // Not a folder → treat the whole arg as the slug.
      slug = parts.join('-');
    }
  }
  await runFullValidation(target, slug);
}

async function runFullValidation(root: string, slug?: string): Promise<void> {
  const docsSystem = findDocsSystem(root);
  if (!docsSystem) {
    console.log(chalk.red('  ✖ Could not find the docs-system framework.'));
    console.log(
      chalk.gray('    Expected: system-validation/docs-system/reverse-scan/01-master-scan-prompt.md'),
    );
    return;
  }

  const masterFile = path.join(docsSystem, 'reverse-scan', '01-master-scan-prompt.md');
  const scanPrompt = extractScanPrompt(masterFile);

  // Path to the framework, expressed for Cline. If the framework lives INSIDE
  // the workspace, a relative path works. If it lives OUTSIDE (e.g. the parent
  // monorepo, when scanning a scoped repo like test-full-repo), use the ABSOLUTE
  // path — Cline can't reach a "../" path above its workspace root.
  const relToRoot = path.relative(root, docsSystem);
  const frameworkInsideRoot = !relToRoot.startsWith('..') && !path.isAbsolute(relToRoot);
  const docsPath = frameworkInsideRoot ? relToRoot.replace(/\\/g, '/') : docsSystem.replace(/\\/g, '/');
  const projectSlug = (slug || 'full-validation').replace(/[^a-z0-9-]/gi, '-').toLowerCase();

  // Wrap the master prompt with concrete locations so Cline doesn't have to
  // guess where the framework templates live or where to write output.
  const wrapper = [
    `You are running a FULL SYSTEM VALIDATION of the project at the current working directory (${root}).`,
    '',
    'IMPORTANT PATH FACTS (use these EXACT absolute/relative locations):',
    `- The docs-system framework (master prompt, scan-phase guide, flaw rules, and the`,
    `  project-docs / codex-handoff TEMPLATES) is located at: ${docsPath}/`,
    `- So when the instructions below say "docs-system/templates/...", read from`,
    `  "${docsPath}/templates/...". When they say "docs-system/reverse-scan/...", read from`,
    `  "${docsPath}/reverse-scan/...".`,
    `- Write ALL generated output under: scan-results/${projectSlug}/ (inside the workspace ${root}).`,
    `- Read the template files under ${docsPath}/templates/ FIRST, before scanning code.`,
    `- Scan EVERY source file in the workspace (${root}) thoroughly — this is a small repo,`,
    '  so do not skip files; there is no large vendor/clone tree to exclude here.',
    '',
    'Follow the master scan prompt below exactly. Begin with the Mandatory Pre-Scan, then',
    'work through all 10 phases, then generate the final project-docs and codex-handoff packs.',
    '',
    '======================= MASTER SCAN PROMPT =======================',
    '',
    scanPrompt,
  ].join('\n');

  console.log('');
  console.log(chalk.magenta('  ⟶ Full system validation — launching Cline with the master scan prompt…'));
  console.log(chalk.gray(`    workspace: ${root}`));
  console.log(chalk.gray(`    framework: ${docsPath}/`));
  console.log(chalk.gray(`    output:    ${root}/scan-results/${projectSlug}/`));
  console.log(chalk.yellow('    This is a LONG run — Cline will read many files and write the full docs pack.'));

  await runCline(root, wrapper);
}

async function handleSlash(input: string, session: ChatSession, root: string): Promise<boolean> {
  const [cmd, ...rest] = input.slice(1).split(/\s+/);
  const arg = rest.join(' ').trim();

  switch (cmd.toLowerCase()) {
    case 'help':
      printHelp();
      return true;
    case 'fix':
      // /fix            → fix all issues from the last review
      // /fix <file>     → fix issues for one file
      await runFix(session, root, arg || undefined);
      return true;
    case 'cline':
      // /cline          → hand control to the real, full Cline CLI
      // /cline <task>   → start Cline with an initial task prompt
      await runCline(root, arg || undefined);
      return true;
    case 'validate-full':
    case 'fullvalidate':
    case 'scan':
      // Run the full reverse-scan + documentation via Cline + the master prompt.
      //   /validate-full                  → scan the whole workspace (root)
      //   /validate-full <path>           → scan ONLY that folder (e.g. test-full-repo)
      //   /validate-full <path> <slug>    → scan that folder, output to scan-results/<slug>/
      await runFullValidationCommand(root, arg);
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
    fix it            (apply fixes for the last review)
    fix src/auth.ts   (fix one file)
    summary

  ${chalk.bold('Commands:')}
    /fix [file]       auto-fix issues from the last review (all, or one file)
    /cline [task]     talk directly to the full Cline agent (plan/act, tools, MCP)
    /validate-full [slug]  run the full reverse-scan + documentation via Cline
                           (reads the master scan prompt; writes scan-results/<slug>/)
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
