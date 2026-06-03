import axios from 'axios';
import { Issue, ValidationRequest, ValidationResult } from '../types/shared.js';

/**
 * Direct provider client — a CLI port of
 * extensions/vscode/src/client/LocalAIClient.ts.
 *
 * When the user configures BYOK (their own provider key + provider), the CLI
 * talks straight to OpenRouter / OpenAI / Anthropic, exactly like the sidebar
 * does — no backend, no credits. The same client also powers the chatbot's
 * intent planning via `complete()`.
 */
export class LocalAIClient {
  private provider: string;
  private apiKey: string;
  private model: string;

  constructor(provider: string, apiKey: string, model?: string) {
    this.provider = provider.toLowerCase();
    this.apiKey = apiKey;
    // No hardcoded default — a BYOK user chooses their own model.
    this.model = (model || '').trim();
  }

  /** True once the user has chosen a model. */
  hasModel(): boolean {
    return this.model.length > 0;
  }

  /** Fetch the list of model ids available for this provider/key. */
  async listModels(): Promise<string[]> {
    if (this.provider === 'openrouter') {
      const resp = await axios.get('https://openrouter.ai/api/v1/models', {
        headers: { Authorization: `Bearer ${this.apiKey}` },
        timeout: 30000,
      });
      return (resp.data?.data || []).map((m: any) => m.id).filter(Boolean);
    }
    if (this.provider === 'openai') {
      const resp = await axios.get('https://api.openai.com/v1/models', {
        headers: { Authorization: `Bearer ${this.apiKey}` },
        timeout: 30000,
      });
      return (resp.data?.data || []).map((m: any) => m.id).filter(Boolean);
    }
    if (this.provider === 'anthropic') {
      const resp = await axios.get('https://api.anthropic.com/v1/models', {
        headers: { 'x-api-key': this.apiKey, 'anthropic-version': '2023-06-01' },
        timeout: 30000,
      });
      return (resp.data?.data || []).map((m: any) => m.id).filter(Boolean);
    }
    return [];
  }

  /** Retry transient provider failures (429 rate-limit, 5xx) with backoff. */
  private async withRetry<T>(fn: () => Promise<T>): Promise<T> {
    const delays = [1500, 4000, 8000];
    let lastErr: any;
    for (let attempt = 0; attempt <= delays.length; attempt++) {
      try {
        return await fn();
      } catch (e: any) {
        lastErr = e;
        const status = e?.response?.status;
        const netErr =
          !e?.response &&
          ['ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET', 'ETIMEDOUT'].includes(e?.code);
        const retryable = status === 429 || (status >= 500 && status < 600) || netErr;
        if (retryable && attempt < delays.length) {
          await new Promise((r) => setTimeout(r, delays[attempt]));
          continue;
        }
        throw e;
      }
    }
    throw lastErr;
  }

  /** Low-level completion — returns the raw assistant text. */
  async complete(system: string, user: string, jsonMode = true): Promise<string> {
    if (!this.model) {
      throw new Error('No model selected — run /models to pick one (or /model <slug>).');
    }
    try {
      if (this.provider === 'openrouter')
        return await this.withRetry(() => this.callOpenRouter(system, user, jsonMode));
      if (this.provider === 'openai')
        return await this.withRetry(() => this.callOpenAI(system, user, jsonMode));
      if (this.provider === 'anthropic')
        return await this.withRetry(() => this.callAnthropic(system, user));
      throw new Error(`Provider "${this.provider}" not supported for local/BYOK calls.`);
    } catch (error: any) {
      // Surface the provider's real error (e.g. "No endpoints found for
      // <model>", "Insufficient credits") instead of a bare axios message.
      const data = error?.response?.data;
      const status = error?.response?.status;
      const providerMsg =
        data?.error?.message || data?.error || data?.message || error?.message || 'unknown error';
      const detail = typeof providerMsg === 'string' ? providerMsg : JSON.stringify(providerMsg);
      throw new Error(`${this.provider} model "${this.model}"${status ? ` [HTTP ${status}]` : ''}: ${detail}`);
    }
  }

  async validateLocally(request: ValidationRequest): Promise<ValidationResult> {
    const systemPrompt = `You are Villa AI — an expert software engineer and security researcher.
Review the following code and identify bugs, security vulnerabilities, and performance issues.
Return ONLY a JSON object in this exact shape:
{
  "issues": [
    {
      "severity": "critical" | "major" | "minor" | "info",
      "message": "What's wrong, what breaks at runtime, and why",
      "line": 1,
      "endLine": 1,
      "existingCode": "the exact original line(s), verbatim",
      "improvedCode": "the corrected replacement, verbatim — MUST differ from existingCode; omit if no concrete fix",
      "ruleId": "optional-slug"
    }
  ]
}
If there are no issues, return {"issues": []}. Do not fabricate issues.`;

    const prompt = `Review the following ${request.language || 'code'} in file "${request.fileName}":\n\n\`\`\`${request.language || ''}\n${request.content}\n\`\`\``;

    const raw = await this.complete(systemPrompt, prompt, true);
    return this.parseResponse(raw, request.fileName);
  }

  /** Validate many files with bounded concurrency (project / multi-file scope). */
  async validateMultipleLocally(
    files: Array<{ content: string; fileName: string; language?: string }>,
    options: {
      concurrency?: number;
      onFileComplete?: (info: {
        file: { fileName: string };
        issues: Issue[];
        error?: string;
        completed: number;
        total: number;
      }) => void;
    } = {},
  ): Promise<ValidationResult> {
    const concurrency = Math.max(1, options.concurrency ?? 3);
    const allIssues: Issue[] = [];
    const startedAt = Date.now();
    let completed = 0;
    const total = files.length;
    let cursor = 0;

    const next = () => (cursor >= files.length ? undefined : files[cursor++]);

    const worker = async (): Promise<void> => {
      for (let file = next(); file !== undefined; file = next()) {
        let issues: Issue[] = [];
        let errorMsg: string | undefined;
        try {
          const result = await this.validateLocally({
            content: file.content,
            fileName: file.fileName,
            language: file.language,
          });
          issues = (result.issues || []).map((i) => ({ ...i, fileName: file.fileName }));
          allIssues.push(...issues);
        } catch (err: any) {
          errorMsg = err?.message || 'unknown error';
        }
        completed++;
        options.onFileComplete?.({ file, issues, error: errorMsg, completed, total });
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(concurrency, files.length) }, () => worker()),
    );

    return {
      issues: allIssues,
      metadata: {
        validatorVersion: 'Local-AI-1.0',
        executionTime: Date.now() - startedAt,
        validatorsUsed: [`local-${this.provider}`],
        provider: this.provider,
        model: this.model,
      },
    };
  }

  private async callOpenRouter(system: string, user: string, jsonMode: boolean): Promise<string> {
    const resp = await axios.post(
      'https://openrouter.ai/api/v1/chat/completions',
      {
        model: this.model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
      },
      {
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'HTTP-Referer': 'https://villacode.site',
          'X-Title': 'Villa Code CLI',
        },
        timeout: 120000,
      },
    );
    return resp.data.choices[0].message.content;
  }

  private async callOpenAI(system: string, user: string, jsonMode: boolean): Promise<string> {
    const resp = await axios.post(
      'https://api.openai.com/v1/chat/completions',
      {
        model: this.model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
      },
      { headers: { Authorization: `Bearer ${this.apiKey}` }, timeout: 120000 },
    );
    return resp.data.choices[0].message.content;
  }

  private async callAnthropic(system: string, user: string): Promise<string> {
    const resp = await axios.post(
      'https://api.anthropic.com/v1/messages',
      {
        model: this.model,
        max_tokens: 4096,
        system,
        messages: [{ role: 'user', content: user }],
      },
      {
        headers: {
          'x-api-key': this.apiKey,
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json',
        },
        timeout: 120000,
      },
    );
    return resp.data.content[0].text;
  }

  private parseResponse(content: string, fileName: string): ValidationResult {
    try {
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      const jsonStr = jsonMatch ? jsonMatch[0] : content;
      const parsed = JSON.parse(jsonStr);

      const issues: Issue[] = (parsed.issues || []).map((i: any) => {
        const startLine = i.line || i.startLine || 1;
        const endLine = i.endLine || startLine;
        const replacement = i.improvedCode;
        const existingCode = i.existingCode;
        const hasFix =
          typeof replacement === 'string' &&
          replacement.length > 0 &&
          String(replacement).trim() !== String(existingCode ?? '').trim();
        return {
          message: i.message || 'Issue found',
          severity: i.severity || 'minor',
          source: i.source || `local-${this.provider}`,
          ruleId: i.ruleId,
          fileName,
          range: {
            startLine,
            startCol: i.column || 1,
            endLine,
            endCol: (i.column || 1) + 10,
          },
          ...(hasFix && {
            suggestedFix: { description: i.fix || '', replacement, existingCode },
          }),
        } as Issue;
      });

      return {
        issues,
        fileName,
        metadata: {
          validatorVersion: 'Local-AI-1.0',
          executionTime: 0,
          validatorsUsed: [`local-${this.provider}`],
          provider: this.provider,
          model: this.model,
        },
      };
    } catch {
      throw new Error('AI returned an invalid response format.');
    }
  }
}
