import { loadConfig } from '../utils/config.js';
import { LocalAIClient } from '../client/LocalAIClient.js';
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
    const ai = this.aiClient();
    if (ai) {
      try {
        return await this.planWithAI(ai, message, candidateFiles);
      } catch {
        // Fall through to heuristics if the AI call fails.
      }
    }
    return this.planHeuristic(message);
  }

  private aiClient(): LocalAIClient | null {
    const cfg = loadConfig();
    if (cfg.byokApiKey && cfg.byokApiKey.length > 10 && cfg.provider) {
      return new LocalAIClient(cfg.provider, cfg.byokApiKey, cfg.model);
    }
    return null;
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
  planHeuristic(message: string): ChatPlan {
    const lower = message.toLowerCase();

    if (GIT_WORDS.some((w) => lower.includes(w))) {
      return { scope: 'git-changed', reply: 'Reviewing your changed files…' };
    }
    if (PROJECT_WORDS.some((w) => lower.includes(w))) {
      const patterns = this.extractPatterns(message);
      return { scope: 'project', patterns, reply: 'Reviewing the project…' };
    }

    const paths = this.extractPaths(message);
    if (paths.length === 1) {
      return { scope: 'file', paths, reply: `Reviewing ${paths[0]}…` };
    }
    if (paths.length > 1) {
      return { scope: 'files', paths, reply: `Reviewing ${paths.length} files…` };
    }

    // Nothing actionable — treat as a question / greeting.
    return {
      scope: 'none',
      reply:
        "Tell me what to review — a file (e.g. `src/auth.ts`), a few comma-separated files, `the whole project`, or `changed files`. Type /help for commands.",
    };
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
