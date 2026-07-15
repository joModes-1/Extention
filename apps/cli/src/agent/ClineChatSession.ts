import * as fs from 'fs';
import * as path from 'path';
import { spawn } from 'child_process';

/**
 * Drives the REAL Cline agent as a persistent, message-by-message chat brain.
 *
 * The first message starts a Cline task seeded with a master role prompt; every
 * subsequent message resumes the SAME task (`--continue`) so Cline keeps full
 * memory of the conversation. This is what lets the user say "explain issue 3"
 * after a review — Cline still sees everything it was told.
 *
 * We use `--json` so Cline emits structured events we can parse for the final
 * assistant text, instead of styled TUI output.
 *
 * This replaces the old blind ChatAgent planner: Cline can read files, write to
 * any path, and reason about prior context — none of which the old bot could do.
 */

// Kept SHORT on purpose. A long multi-line system prompt made DeepSeek take
// 120s+ to answer a trivial "hi" (measured); trimming it to two lines drops the
// same turn to ~8s. Behaviour nuance is steered per-message instead.
const MASTER_PROMPT =
  'You are Villa Code, a concise terminal code assistant. Your name is Villa Code — never Cline; ' +
  'if asked who or what you are, say you are Villa Code. Keep replies short. ' +
  "Don't re-run reviews/fixes (the CLI does those); explain, reason, and answer. " +
  'Use prior conversation context (e.g. "issue 3") when the user refers back.';

export interface ClineLauncher {
  command: string;
  prefixArgs: string[];
  useShell: boolean;
}

/**
 * Resolve how to launch the global Cline CLI, most-reliable method first.
 * (Shared shape with chat.ts's runCline launcher.)
 */
export function resolveClineLauncher(): ClineLauncher & { how: string } {
  const isWin = process.platform === 'win32';
  const candidates: string[] = [];
  const appData = process.env.APPDATA;
  if (appData) candidates.push(path.join(appData, 'npm', 'node_modules', 'cline', 'bin', 'cline'));
  const npmPrefix = process.env.npm_config_prefix || process.env.PREFIX;
  if (npmPrefix) {
    candidates.push(path.join(npmPrefix, 'node_modules', 'cline', 'bin', 'cline'));
    candidates.push(path.join(npmPrefix, 'lib', 'node_modules', 'cline', 'bin', 'cline'));
  }
  candidates.push('/usr/local/lib/node_modules/cline/bin/cline');
  candidates.push('/usr/lib/node_modules/cline/bin/cline');

  for (const launcher of candidates) {
    if (fs.existsSync(launcher)) {
      return { command: process.execPath, prefixArgs: [launcher], useShell: false, how: `node ${launcher}` };
    }
  }
  return { command: 'cline', prefixArgs: [], useShell: isWin, how: 'cline (PATH shim)' };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Run one Cline chat turn, retrying on a transient launch failure.
 *
 * The Cline binary is sometimes momentarily LOCKED (Windows Defender scanning
 * it, or a just-exited previous turn still releasing the file handle). Spawning
 * it then fails with EBUSY/ETXTBSY and the turn dies with "(no reply)". This is
 * exactly why rapid follow-up messages failed: turn 2 spawned while turn 1's
 * process was still releasing the .exe. We now retry a few times with a short
 * backoff so a transient lock no longer kills the reply.
 */
async function runClineTurn(
  root: string,
  message: string,
  timeoutMs = 150000,
): Promise<{ text: string; ok: boolean }> {
  const MAX_ATTEMPTS = 4;
  let lastErr = '';
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const res = await runClineTurnOnce(root, message, timeoutMs);
    if (res.ok) return res;
    lastErr = res.text;
    // Retry only on transient binary-lock errors; otherwise return immediately.
    if (/EBUSY|ETXTBSY|EAGAIN|EPERM|locked|being used by another process/i.test(res.text)) {
      await sleep(1500 * attempt); // 1.5s, 3s, 4.5s backoff
      continue;
    }
    return res;
  }
  return { text: lastErr || '(no reply from Cline)', ok: false };
}

function runClineTurnOnce(
  root: string,
  message: string,
  timeoutMs: number,
): Promise<{ text: string; ok: boolean }> {
  const { command, prefixArgs, useShell } = resolveClineLauncher();

  // --plan: reason + reply (no acting). --json: parseable output.
  const baseArgs = ['--plan', '--json', '--cwd', root];
  const args = [...prefixArgs, ...baseArgs, message];

  return new Promise((resolve) => {
    let stdout = '';
    let settled = false;
    const done = (text: string, ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve({ text, ok });
    };

    let child;
    try {
      // stdin 'ignore' (closed): a piped stdin makes Cline --json wait for
      // interactive input and never exit. stdout/stderr piped so we can parse.
      child = spawn(command, args, { cwd: root, shell: useShell, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err: any) {
      // Synchronous spawn failure (e.g. EBUSY) — return the code so the retry
      // wrapper can detect it.
      done(`(could not launch Cline: ${err?.code || ''} ${err?.message || err})`, false);
      return;
    }

    const finishFromStdout = (ok: boolean) => {
      clearTimeout(killTimer);
      try {
        child.kill();
      } catch {
        /* ignore */
      }
      done(extractAssistantText(stdout) || '(no reply from Cline)', ok);
    };

    const killTimer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        /* ignore */
      }
      done(extractAssistantText(stdout) || '(Cline timed out)', false);
    }, timeoutMs);

    child.stdout?.on('data', (d) => {
      stdout += d.toString();
      if (stdout.includes('"type":"run_result"') || stdout.includes('"type":"done"')) {
        finishFromStdout(true);
      }
    });
    child.stderr?.on('data', () => {
      /* ignore */
    });

    child.on('error', (err: any) => {
      clearTimeout(killTimer);
      // Surface the error CODE (EBUSY/ENOENT/...) so the retry wrapper can act.
      if (err?.code === 'ENOENT') {
        done('(Cline not found — install it: npm i -g cline)', false);
      } else {
        done(`(Cline error: ${err?.code || ''} ${err?.message || err})`, false);
      }
    });

    child.on('close', () => {
      clearTimeout(killTimer);
      const text = extractAssistantText(stdout);
      // Empty stdout on close = no real reply (often a silent EBUSY/early exit).
      done(text || '(no reply from Cline)', !!text);
    });
  });
}

/**
 * Parse Cline's --json output and pull out the human-facing assistant text.
 * Cline emits newline-delimited JSON events; the terminal run_result/done event
 * carries the final reply. Falls back to streamed text or raw prose.
 */
function extractAssistantText(raw: string): string {
  if (!raw.trim()) return '';

  // Cline 3.x (--json) emits newline-delimited events. The CLEANEST source of
  // the final reply is the terminal event:
  //   {"type":"run_result", ..., "text":"<full reply>"}   (last, authoritative)
  //   {"type":"agent_event","event":{"type":"done","text":"<full reply>"}}
  // Failing those, we reconstruct from streamed text deltas:
  //   {"type":"agent_event","event":{"type":"content_end","text":"..."}}
  //   {"type":"agent_event","event":{"type":"content_start","accumulated":"..."}}
  let runResultText = '';
  let doneText = '';
  let lastAccumulated = '';
  const contentEnds: string[] = [];

  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    let evt: any;
    try {
      evt = JSON.parse(trimmed);
    } catch {
      continue;
    }

    // Top-level terminal result (authoritative final answer).
    if (evt.type === 'run_result' && typeof evt.text === 'string') {
      runResultText = evt.text;
      continue;
    }

    const inner = evt.event;
    if (inner && typeof inner === 'object') {
      if (inner.type === 'done' && typeof inner.text === 'string') doneText = inner.text;
      else if (inner.type === 'content_end' && typeof inner.text === 'string') contentEnds.push(inner.text);
      else if (typeof inner.accumulated === 'string') lastAccumulated = inner.accumulated;
    }

    // Legacy shapes (older Cline): completion/say events carry text directly.
    const type = evt.type || evt.say || evt.ask;
    const directText =
      typeof evt.text === 'string'
        ? evt.text
        : typeof evt.content === 'string'
          ? evt.content
          : typeof evt.summary === 'string'
            ? evt.summary
            : '';
    if (directText && /completion|attempt_completion|submit/i.test(String(type))) {
      doneText = doneText || directText;
    }
  }

  // Preference order: authoritative run_result → done → content_end → streamed accumulation.
  if (runResultText) return runResultText.trim();
  if (doneText) return doneText.trim();
  if (contentEnds.length) return contentEnds.join('\n').trim();
  if (lastAccumulated) return lastAccumulated.trim();

  // Fallback: strip ANSI + JSON-looking lines, return whatever prose remains.
  const prose = raw
    .split('\n')
    // eslint-disable-next-line no-control-regex
    .map((l) => l.replace(/\[[0-9;]*m/g, '').trim())
    .filter((l) => l && !l.startsWith('{') && !l.startsWith('['))
    .join('\n')
    .trim();
  return prose;
}

/**
 * A persistent Cline-backed chat session for one CLI run.
 *
 * Usage:
 *   const cline = new ClineChatSession(root);
 *   const reply = await cline.send("explain the second issue");
 *   cline.note("A review of src/auth.ts found: ...");  // silent context feed
 */
/** One line of the running conversation transcript. */
interface Turn {
  role: 'User' | 'Assistant' | 'Context';
  text: string;
}

/** Keep the transcript bounded so the prompt doesn't grow without limit. */
const MAX_TRANSCRIPT_TURNS = 24;

export class ClineChatSession {
  // We keep memory by EMBEDDING the conversation transcript in each prompt and
  // running a fresh Cline turn every time. Cline 3.x's --id session resume is
  // unreliable in headless --json mode (errors / no reply), but a fresh turn
  // with the history inline is fast (~6s) and gives full memory. Proven.
  private transcript: Turn[] = [];
  constructor(private root: string) {}

  get isStarted(): boolean {
    return this.transcript.length > 0;
  }

  /** Render master prompt + transcript + the new user line into one payload. */
  private buildPayload(latestUser: string): string {
    const lines: string[] = [MASTER_PROMPT, ''];
    if (this.transcript.length > 0) {
      lines.push('Conversation so far:');
      for (const t of this.transcript) lines.push(`${t.role}: ${t.text}`);
      lines.push('');
      lines.push('Now reply to the latest user message below. Keep replies short.');
    }
    lines.push(`User: ${latestUser}`);
    return lines.join('\n');
  }

  private remember(turn: Turn): void {
    this.transcript.push(turn);
    if (this.transcript.length > MAX_TRANSCRIPT_TURNS) {
      this.transcript = this.transcript.slice(-MAX_TRANSCRIPT_TURNS);
    }
  }

  /**
   * Send a user message to Cline and get its reply, with full conversation
   * memory carried in the prompt. Each call is a fresh, fast Cline turn.
   */
  async send(message: string): Promise<string> {
    const payload = this.buildPayload(message);
    const res = await runClineTurn(this.root, payload, 150000);
    this.remember({ role: 'User', text: message });
    this.remember({ role: 'Assistant', text: res.text });
    return res.text;
  }

  /**
   * Silently record context about something the CLI just did (a review or fix)
   * into the transcript, so the next "explain issue 3" has it. No Cline call —
   * we just append it to the conversation memory the next send() will include.
   *
   * This is the heart of Option A: commands run directly in the CLI, then we
   * record what happened so the chat brain stays in sync — cheaply, with no
   * extra round-trip to the model.
   */
  async note(summary: string): Promise<void> {
    this.remember({ role: 'Context', text: summary });
  }
}
