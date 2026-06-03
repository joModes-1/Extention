import axios from 'axios';
import { loadConfig } from '../utils/config.js';
import { ValidationCache } from '../cache/ValidationCache.js';
import { authManager } from '../auth/AuthManager.js';
import { LocalAIClient } from './LocalAIClient.js';
import { Issue, ValidationResult, Severity } from '../types/shared.js';

// Re-export for the formatters/commands that import these from here.
export type { Issue, ValidationResult } from '../types/shared.js';
// Back-compat alias — older command/formatter code imports `ValidationIssue`.
export type ValidationIssue = Issue;

/** Map backend severities (critical/major/minor/info) to the CLI display set. */
export function displaySeverity(s: Severity | string | undefined): 'error' | 'warning' | 'info' {
  switch ((s || '').toLowerCase()) {
    case 'critical':
    case 'major':
    case 'error':
      return 'error';
    case 'minor':
    case 'warning':
      return 'warning';
    default:
      return 'info';
  }
}

/** Normalize backend severities (critical/major/minor/info) to the CLI's
 *  three-level display set so existing `severity === 'error'` filters across
 *  the commands keep working unchanged. */
function normalizeIssues(issues: Issue[]): Issue[] {
  return (issues ?? []).map((i) => ({ ...i, severity: displaySeverity(i.severity) }));
}

function issueLine(issue: Issue): number {
  return issue.range?.startLine ?? issue.line ?? 1;
}

function issueCol(issue: Issue): number {
  return issue.range?.startCol ?? issue.column ?? 1;
}

export function formatTable(result: ValidationResult): string {
  const issues = result.issues ?? [];
  const fileName = result.fileName ?? 'file';
  if (issues.length === 0) return `No issues found in ${fileName}`;

  let output = `\nValidation Results: ${fileName}\n`;
  output += '─'.repeat(90) + '\n';
  output += `Severity   │ Line:Col  │ Rule                 │ Message\n`;
  output += '─'.repeat(90) + '\n';
  for (const issue of issues) {
    const sev = displaySeverity(issue.severity).padEnd(10);
    const lc = `${issueLine(issue)}:${issueCol(issue)}`.padEnd(9);
    const rule = (issue.ruleId?.substring(0, 19) || 'ai-reasoning').padEnd(20);
    const msg = issue.message?.substring(0, 60) || 'No message';
    output += `${sev} │ ${lc} │ ${rule} │ ${msg}\n`;
  }
  output += '─'.repeat(90) + '\n';
  return output;
}

export function formatIssue(fileName: string, issue: Issue): string {
  return `${fileName}:${issueLine(issue)}:${issueCol(issue)} - ${displaySeverity(issue.severity)} - ${issue.message} (${issue.ruleId || 'unknown'})`;
}

export class ValidationClient {
  private apiUrl: string;
  private cache: ValidationCache;

  constructor() {
    this.apiUrl = loadConfig().apiUrl;
    this.cache = new ValidationCache();
  }

  getCacheStats() {
    return this.cache.getStats();
  }

  clearCache(): void {
    this.cache.clear();
  }

  /**
   * True when the user has configured BYOK (their own provider key) — the CLI
   * then calls the provider directly, mirroring the extension's behaviour.
   */
  private byok(): LocalAIClient | null {
    const cfg = loadConfig();
    if (cfg.byokApiKey && cfg.byokApiKey.length > 10 && cfg.provider) {
      return new LocalAIClient(cfg.provider, cfg.byokApiKey, cfg.model);
    }
    return null;
  }

  async validateFile(
    content: string,
    fileName: string,
    options: { language?: string; skipCache?: boolean; autoFix?: boolean } = {},
  ): Promise<ValidationResult> {
    if (!options.skipCache) {
      const cached = this.cache.get(fileName, content);
      if (cached) {
        return { ...cached, metadata: { ...cached.metadata, cached: true, cacheHit: true } };
      }
    }

    const cfg = loadConfig();
    const language = options.language || this.detectLanguage(fileName);

    let result: ValidationResult;

    const local = this.byok();
    if (local) {
      // BYOK: call the user's provider directly (no backend, no credits).
      const r = await local.validateLocally({ content, fileName, language, fileType: 'code' });
      result = { ...r, fileName };
    } else {
      result = await this.validateViaBackend(content, fileName, language, cfg.maxIssues, cfg.privacyMode);
    }

    result.fileName = fileName;
    result.issues = normalizeIssues(result.issues);
    result.metadata = { ...result.metadata, cached: false, cacheHit: false };

    if (!options.skipCache) {
      this.cache.set(fileName, content, result, { language });
    }
    return result;
  }

  private async validateViaBackend(
    content: string,
    fileName: string,
    language: string,
    maxIssues?: number,
    privacyMode?: string,
  ): Promise<ValidationResult> {
    const headers = await this.authHeaders();
    try {
      const response = await axios.post(
        `${this.apiUrl}/api/v1/validate/sync`,
        {
          content,
          fileName,
          fileType: 'code',
          language,
          preferences: {
            maxIssues: maxIssues ?? 100,
            ...(privacyMode ? { privacyMode } : {}),
          },
        },
        { headers, timeout: 180000 },
      );

      const data = response.data?.data ?? response.data;
      return {
        issues: (data?.issues ?? []) as Issue[],
        fileName,
        timestamp: new Date().toISOString(),
        duration: data?.duration ?? 0,
        stats: data?.stats,
        metadata: data?.metadata ?? {},
      };
    } catch (error) {
      throw normalizeAxiosError(error, 'Validation');
    }
  }

  /** Build auth headers: prefer a (refreshed) JWT, else fall back to X-API-Key. */
  private async authHeaders(): Promise<Record<string, string>> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const token = await authManager.ensureValidToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    } else {
      const apiKey = authManager.getApiKey();
      if (apiKey) headers['X-API-Key'] = apiKey;
    }
    return headers;
  }

  private detectLanguage(fileName: string): string {
    const ext = fileName.split('.').pop()?.toLowerCase();
    const map: Record<string, string> = {
      ts: 'typescript',
      tsx: 'typescript',
      js: 'javascript',
      jsx: 'javascript',
      mjs: 'javascript',
      cjs: 'javascript',
      py: 'python',
      java: 'java',
      go: 'go',
      rs: 'rust',
      rb: 'ruby',
      php: 'php',
      cs: 'csharp',
      cpp: 'cpp',
      c: 'c',
    };
    return map[ext || ''] || 'typescript';
  }
}

function normalizeAxiosError(error: unknown, label: string): Error {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status;
    const serverMsg = (error.response?.data as any)?.error?.message;
    if (status === 401) {
      return new Error('Not authenticated. Run `ai-validator login` (or set an API key with `ai-validator config --set apiKey=...`).');
    }
    if (status === 402 || status === 429) {
      return new Error(serverMsg || 'Quota or credit limit reached. Check your plan, or configure BYOK.');
    }
    return new Error(`${label} failed: ${serverMsg || error.message}`);
  }
  return error instanceof Error ? error : new Error(String(error));
}
