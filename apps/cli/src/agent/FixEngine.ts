import * as fs from 'fs';
import { LocalAIClient } from '../client/LocalAIClient.js';
import { byokClient } from '../client/aiMode.js';
import { Issue } from '../types/shared.js';

export interface FixResult {
  file: string;
  changed: boolean;
  backupPath?: string;
  changedLines?: number;
  summary: string;
}

function detectLanguage(fileName: string): string {
  const ext = fileName.split('.').pop()?.toLowerCase();
  const map: Record<string, string> = {
    ts: 'typescript', tsx: 'tsx', js: 'javascript', jsx: 'jsx',
    py: 'python', go: 'go', rs: 'rust', java: 'java', rb: 'ruby', php: 'php', cs: 'csharp',
  };
  return map[ext || ''] || '';
}

function normalize(s: string): string {
  return s.replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').trim();
}

function countChangedLines(a: string, b: string): number {
  const al = a.split('\n');
  const bl = b.split('\n');
  let diff = Math.abs(al.length - bl.length);
  const min = Math.min(al.length, bl.length);
  for (let i = 0; i < min; i++) if (al[i] !== bl[i]) diff++;
  return diff;
}

/** Extract the first fenced code block, or the whole text if none. */
function extractCode(text: string): string {
  const fence = text.match(/```[a-zA-Z]*\n([\s\S]*?)```/);
  return (fence ? fence[1] : text).replace(/\s+$/, '') + '\n';
}

/**
 * Applies fixes to files. When a BYOK provider is configured it asks the AI to
 * rewrite the whole file cleanly ("make it clean"); otherwise it applies the
 * discrete suggestedFix replacements that came back from validation. The
 * original is always backed up to <file>.villabak before writing.
 */
export class FixEngine {
  private aiClient(): LocalAIClient | null {
    const client = byokClient();
    return client && client.hasModel() ? client : null;
  }

  async fixFile(absPath: string, relPath: string, issues: Issue[]): Promise<FixResult> {
    const original = fs.readFileSync(absPath, 'utf-8');
    let corrected: string | null = null;

    const ai = this.aiClient();
    if (ai) {
      corrected = await this.aiRewrite(ai, relPath, original, issues);
    } else {
      corrected = this.applyPatches(original, issues);
    }

    if (!corrected || normalize(corrected) === normalize(original)) {
      return { file: relPath, changed: false, summary: 'no changes needed' };
    }

    const backupPath = `${absPath}.villabak`;
    fs.writeFileSync(backupPath, original);
    fs.writeFileSync(absPath, corrected);
    const changedLines = countChangedLines(original, corrected);
    return {
      file: relPath,
      changed: true,
      backupPath,
      changedLines,
      summary: `rewritten · ${changedLines} line(s) changed`,
    };
  }

  private async aiRewrite(
    ai: LocalAIClient,
    relPath: string,
    content: string,
    issues: Issue[],
  ): Promise<string> {
    const lang = detectLanguage(relPath);
    const issueList = issues.length
      ? issues.map((i) => `- L${i.range?.startLine ?? i.line ?? '?'}: ${i.message}`).join('\n')
      : '- (no specific issues listed; fix any clear bugs and clean up)';

    const system = `You are a senior software engineer. Rewrite the given source file so it fixes all listed issues and any other clear bugs, while preserving the file's behaviour, public API, imports, and coding style. Do NOT add explanations or comments about the changes. Return ONLY the COMPLETE corrected file content inside a single \`\`\`${lang} code block.`;

    const user = `File: ${relPath}

Issues to fix:
${issueList}

Current content:
\`\`\`${lang}
${content}
\`\`\``;

    const raw = await ai.complete(system, user, false);
    return extractCode(raw);
  }

  /** Non-AI fallback: apply discrete replacements from validation. */
  private applyPatches(content: string, issues: Issue[]): string {
    let out = content;
    for (const issue of issues) {
      const fix = issue.suggestedFix;
      if (!fix?.replacement) continue;
      const existing = fix.existingCode;
      if (existing && out.includes(existing)) {
        out = out.replace(existing, fix.replacement);
      }
    }
    return out;
  }
}

/** Heuristic: is the user asking to apply a fix? */
export function isFixIntent(message: string): boolean {
  const m = message.toLowerCase().trim();
  return (
    /^fix\b/.test(m) ||
    /\b(make|made) it clean\b/.test(m) ||
    /\bclean (it|this|the file) up\b/.test(m) ||
    /\bapply (the )?fix(es)?\b/.test(m) ||
    /\bfix (it|this|them|the (issue|issues|bug|bugs|file))\b/.test(m)
  );
}

/** Pull explicit file paths out of a fix message (so "fix src/a.ts" targets it). */
export function extractPathsFromFix(message: string): string[] {
  return message
    .split(/[\s,]+/)
    .map((t) => t.replace(/^["'`]|["'`:]$/g, '').trim())
    .filter((t) => /\.[a-z]{1,5}$/i.test(t) || t.includes('/') || t.includes('\\'));
}
