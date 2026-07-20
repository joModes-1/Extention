import axios from 'axios';
import { LocalAIClient } from '../client/LocalAIClient.js';
import { byokClient, isPlatformUser } from '../client/aiMode.js';
import { authManager } from '../auth/AuthManager.js';
import { loadConfig } from '../utils/config.js';
import { ChatPlan, PlanScope } from '../types/shared.js';

/**
 * The chatbot's brain. Turns a natural-language request ("review my auth file",
 * "validate src/a.ts, src/b.ts", "check the whole project", "review changed
 * files") into a structured plan: which scope + which files to run through the
 * validation pipeline.
 *
 * If the user has a BYOK provider configured, we let the AI decide (it picks
 * the scope + file paths from the candidate list). Otherwise we fall back to a
 * deterministic parser so the chatbot always works, even offline / no key.
 */

const PROJECT_WORDS = ['project', 'whole', 'entire', 'everything', 'all files', 'codebase', 'repo', 'repository'];
const GIT_WORDS = ['git', 'changed', 'staged', 'diff', 'uncommitted', 'modified files'];

export class ChatAgent {
  /**
   * @param candidateFiles relative source paths in the cwd (for the AI to choose from)
   */
  async plan(message: string, candidateFiles: string[]): Promise<ChatPlan> {
    // 1. BYOK mode (not logged in): route with the user's own provider/model.
    const ai = this.aiClient();
    if (ai) {
      try {
        return await this.planWithAI(ai, message, candidateFiles);
      } catch {
        /* fall through */
      }
    }
    // 2. Platform mode (logged in): route through the account's AI on the backend.
    if (isPlatformUser()) {
      try {
        const backend = await this.planViaBackend(message, candidateFiles);
        if (backend) return backend;
      } catch {
        /* fall through */
      }
    }
    // 3. Offline / no AI available: deterministic parsing.
    return this.planHeuristic(message, candidateFiles);
  }

  /** Platform routing — uses the backend /agent/plan (account's Claude). */
  private async planViaBackend(message: string, candidateFiles: string[]): Promise<ChatPlan | null> {
    const cfg = loadConfig();
    const headers = await authManager.authHeaders();
    const resp = await axios.post(
      `${cfg.apiUrl}/api/v1/agent/plan`,
      { message, candidateFiles: candidateFiles.slice(0, 300) },
      { headers, timeout: 60000 },
    );
    const data = resp.data?.data ?? resp.data;
    if (!data || data.fallback) return null; // backend asked us to use heuristics
    const scope: PlanScope = ['file', 'files', 'project', 'git-changed', 'none'].includes(data.scope)
      ? data.scope
      : 'none';
    return {
      scope,
      paths: Array.isArray(data.paths) ? data.paths.map(String) : undefined,
      patterns: Array.isArray(data.patterns) ? data.patterns.map(String) : undefined,
      reply: typeof data.reply === 'string' && data.reply.trim() ? data.reply.trim() : 'On it.',
      creditBalance: typeof data.creditBalance === 'number' ? data.creditBalance : undefined,
    };
  }

  // AI routing only when in BYOK mode (not logged in). Platform users route via
  // the deterministic heuristic parser — no external AI call for routing.
  private aiClient(): LocalAIClient | null {
    const client = byokClient();
    // Need a chosen model to plan with; otherwise fall back to heuristics.
    return client && client.hasModel() ? client : null;
  }

  private async planWithAI(ai: LocalAIClient, message: string, candidateFiles: string[]): Promise<ChatPlan> {
    const fileList = candidateFiles.slice(0, 300).join('\n');
    const system = `You are the router for the Villa AI code-review CLI. Decide how to fulfil the user's request by choosing ONE scope and the files involved. You DO NOT review code yourself — you only route to the validation pipeline.

Scopes:
- "file": review one specific file (put it in paths)
- "files": review several specific files (put them all in paths)
- "project": review the whole project / a set matched by patterns (e.g. ["*.ts"])
- "git-changed": review files changed in git
- "none": the user is just chatting/asking a question — answer them in "reply" and review nothing

Pick file paths ONLY from this candidate list (relative paths):
${fileList || '(no source files found in the current directory)'}

Return ONLY JSON:
{"scope":"file|files|project|git-changed|none","paths":["..."],"patterns":["*.ts"],"reply":"one short conversational sentence to the user"}`;

    const raw = await ai.complete(system, message, true);
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : raw);

    const scope: PlanScope = ['file', 'files', 'project', 'git-changed', 'none'].includes(parsed.scope)
      ? parsed.scope
      : 'none';
    return {
      scope,
      paths: Array.isArray(parsed.paths) ? parsed.paths.map(String) : undefined,
      patterns: Array.isArray(parsed.patterns) ? parsed.patterns.map(String) : undefined,
      reply: typeof parsed.reply === 'string' && parsed.reply.trim() ? parsed.reply.trim() : 'On it.',
    };
  }

  /** Deterministic intent parsing — no AI required. */
  planHeuristic(message: string, candidateFiles: string[] = []): ChatPlan {
    const lower = message.toLowerCase();

    if (GIT_WORDS.some((w) => lower.includes(w))) {
      return { scope: 'git-changed', reply: 'Reviewing your changed files…' };
    }

    // Explicit paths win over everything else.
    const paths = this.extractPaths(message);
    if (paths.length === 1) {
      return { scope: 'file', paths, reply: `Reviewing ${paths[0]}…` };
    }
    if (paths.length > 1) {
      return { scope: 'files', paths, reply: `Reviewing ${paths.length} files…` };
    }

    if (PROJECT_WORDS.some((w) => lower.includes(w))) {
      const patterns = this.extractPatterns(message);
      return { scope: 'project', patterns, reply: 'Reviewing the project…' };
    }

    // "choose / pick a (new) file for me" — let the assistant select one.
    if (this.isChooseIntent(lower) && candidateFiles.length > 0) {
      const chosen = this.pickFile(message, candidateFiles);
      return { scope: 'file', paths: [chosen], reply: `Picking ${chosen} to review…` };
    }

    // Nothing actionable — treat as a question / greeting.
    return {
      scope: 'none',
      reply:
        "Tell me what to review — a file (e.g. `src/auth.ts`), a few comma-separated files, `the whole project`, `changed files`, or just say `pick a file`. Type /help for commands.",
    };
  }

  private isChooseIntent(lower: string): boolean {
    return /\b(choose|pick|select|surprise me|any file|some file|a file|new file|you (choose|pick|decide|select))\b/.test(
      lower,
    );
  }

  /** Pick a source file from the candidates. Prefers app/src code; varies the
   *  choice so repeated "pick a file" calls don't always return the same one. */
  private pickFile(message: string, candidates: string[]): string {
    const preferred = candidates.filter(
      (f) => !/(^|\/)(index|main|config|types?)\.[a-z]+$/i.test(f),
    );
    const pool = preferred.length ? preferred : candidates;
    // Seed the index off the message length so it differs run-to-run without
    // relying on Math.random (keeps behaviour reproducible per phrasing).
    const idx = (message.length * 7 + pool.length) % pool.length;
    return pool[idx];
  }

  /** Pull file-path-looking tokens out of free text (comma/space separated). */
  private extractPaths(message: string): string[] {
    const tokens = message
      .split(/[\s,]+/)
      .map((t) => t.replace(/^["'`]|["'`:]$/g, '').trim())
      .filter(Boolean);
    return tokens.filter((t) => /\.[a-z]{1,5}$/i.test(t) || t.includes('/') || t.includes('\\'));
  }

  private extractPatterns(message: string): string[] | undefined {
    const m = message.match(/\*\.[a-z]{1,5}/gi);
    return m && m.length ? [...new Set(m)] : undefined;
  }
}
