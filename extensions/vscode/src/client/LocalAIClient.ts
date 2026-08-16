import axios, { AxiosInstance } from 'axios';
import { ValidationRequest, ValidationResult, Issue } from '../types/shared';

export class LocalAIClient {
    private provider: string;
    private apiKey: string;
    private model: string;

    constructor(provider: string, apiKey: string, model: string) {
        this.provider = provider.toLowerCase();
        this.apiKey = apiKey;
        this.model = model || this.getDefaultModel(this.provider);
    }

    private getDefaultModel(provider: string): string {
        switch (provider) {
            case 'anthropic': return 'claude-3-5-sonnet-20240620';
            case 'openai': return 'gpt-4o';
            case 'openrouter': return 'anthropic/claude-3.5-sonnet';
            default: return 'gpt-4o';
        }
    }

    async validateLocally(request: ValidationRequest): Promise<ValidationResult> {
        const systemPrompt = `You are an expert code reviewer: precise, rigorous, and honest.
Review the code snippet and return ONLY a JSON object with an "issues" array.
Each issue: {severity, message, line, column, fixSuggestion, confidence, ruleId, category}
- severity: "critical" (data loss/security), "major" (logic bug), "minor" (correctness), "info" (advisory)
- confidence: "verified" | "confirmed" | "likely" | "speculative"
- category: "security" | "bug" | "api" | "performance" | "error_handling" | "data_integrity" | "style"
STRICT: message under 140 chars, fixSuggestion under 100 chars, no markdown, no preamble.
Report every genuine issue you find. Use confidence levels honestly. Do NOT pad with fabricated issues, but do NOT omit real issues you are reasonably confident about.
If no issues, return {"issues":[]}.`;

        const startedAt = Date.now();
        try {
            // Large files are reviewed in overlapping slices so the model keeps
            // full attention on every line. Single-shot review of >1000-line files
            // measured badly: 86KB file -> 73 issues all pinned to one wrong line
            // (hallucination). Slicing mirrors the server orchestrator pattern.
            const content = request.content || '';
            const lines = content.split('\n');
            if (lines.length > 1100) {
                const merged = await this.validateInSlices(request, lines);
                const usage = this.consumeUsage();
                return {
                    ...merged,
                    metadata: {
                        ...merged.metadata,
                        validatorVersion: 'Local-AI-1.1',
                        executionTime: Date.now() - startedAt,
                        model: this.model,
                        provider: this.provider,
                        ...usage,
                    },
                };
            }

            const prompt = this.buildPrompt(request);
            const response = await this.callApi(systemPrompt, prompt);
            const parsed = this.parseResponse(response, request.fileName || 'unknown');
            const usage = this.consumeUsage();
            return {
                ...parsed,
                metadata: {
                    ...parsed.metadata,
                    validatorVersion: 'Local-AI-1.1',
                    executionTime: Date.now() - startedAt,
                    model: this.model,
                    provider: this.provider,
                    ...usage,
                },
            };
        } catch (error: any) {
            console.error('[LocalAIClient] Direct AI call failed:', error.response?.data || error.message);
            throw new Error(`Local AI validation failed: ${error.message}`);
        }
    }

    /**
     * Review a large file slice-by-slice. Each slice keeps a small overlap with
     * the previous one so issues at slice boundaries aren't lost, then results
     * are merged with line offsets and de-duplicated by (line, message).
     */
    private async validateInSlices(request: ValidationRequest, lines: string[]): Promise<ValidationResult> {
        // Match the proven server orchestrator slice params (SLICE_SIZE_LINES=1050,
        // SLICE_OVERLAP_LINES=50, SLICE_THRESHOLD_LINES=1100). Small slices measured
        // too conservative (8 issues on a 3262-line file) and 2.6x more API calls.
        const SLICE_SIZE = 1050;
        const OVERLAP = 50;
        const totalLines = lines.length;
        const allIssues: Issue[] = [];
        const seen = new Set<string>();

        let start0 = 0;
        let sliceIndex = 0;
        while (start0 < totalLines) {
            let end0 = Math.min(totalLines, start0 + SLICE_SIZE);
            const sliceText = lines.slice(start0, end0).join('\n');
            const sliceStartLine = start0 + 1; // 1-based
            const sliceEndLine = end0; // 1-based
            const systemPrompt = `You are an expert code reviewer: precise, rigorous, and honest.
Review the code snippet and return ONLY a JSON object with an "issues" array.
Each issue: {severity, message, line, column, fixSuggestion, confidence, ruleId, category}
- severity: "critical" (data loss/security), "major" (logic bug), "minor" (correctness), "info" (advisory)
- confidence: "verified" | "confirmed" | "likely" | "speculative"
- category: "security" | "bug" | "api" | "performance" | "error_handling" | "data_integrity" | "style"
STRICT: message under 140 chars, fixSuggestion under 100 chars, no markdown, no preamble.
Report every genuine issue you find. Use confidence levels honestly. Do NOT pad with fabricated issues, but do NOT omit real issues you are reasonably confident about.
The snippet below shows LINES ${sliceStartLine}-${sliceEndLine} of the larger file. Report each issue's line as an OFFSET within this snippet (line 1 = the first line shown), NOT the absolute file line.
If no issues, return {"issues":[]}.`;
            const sliceRequest: ValidationRequest = {
                ...request,
                content: sliceText,
            };
            const prompt = this.buildPrompt(sliceRequest, sliceStartLine, sliceEndLine);
            try {
                const response = await this.callApi(systemPrompt, prompt);
                const parsed = this.parseResponse(response, request.fileName || 'unknown');
                for (const iss of parsed.issues || []) {
                    // Model reports snippet-relative lines (1 = first line shown);
                    // rebase once to absolute file coordinates.
                    const absLine = (iss.line || 1) + (sliceStartLine - 1);
                    const key = `${absLine}:${(iss.message || '').slice(0, 60)}`;
                    if (seen.has(key)) continue;
                    seen.add(key);
                    allIssues.push({ ...iss, line: absLine });
                }
            } catch (e: any) {
                console.error(`[LocalAIClient] Slice ${sliceIndex} failed:`, e.message);
            }
            sliceIndex++;
            if (end0 >= totalLines) break;
            start0 = end0 - OVERLAP;
        }

        return {
            issues: allIssues,
            rawIssues: [],
            metadata: {
                validatorVersion: 'Local-AI-1.1',
                executionTime: 0,
                validatorsUsed: [`local-${this.provider}`],
            },
        };
    }

    /**
     * Validate many files using the user's own provider key.
     * Files are processed with bounded concurrency so we don't blow past the user's
     * AI provider rate limit. Per-file failures are logged and skipped so one bad
     * file doesn't kill the whole project scan.
     *
     * onFileComplete fires after each file finishes (success or fail) so callers can
     * update diagnostics / progress UI as the scan runs, mirroring the SSE stream flow.
     */
    async validateMultipleLocally(
        files: Array<{ content: string; fileName: string; language: string; path?: string; relativePath?: string }>,
        options: {
            concurrency?: number;
            onFileComplete?: (info: {
                file: { content: string; fileName: string; language: string; path?: string; relativePath?: string };
                issues: Issue[];
                error?: string;
                completed: number;
                total: number;
            }) => void;
            shouldCancel?: () => boolean;
        } = {}
    ): Promise<ValidationResult> {
        const concurrency = Math.max(1, options.concurrency ?? 3);
        const onFileComplete = options.onFileComplete;
        const shouldCancel = options.shouldCancel;
        const allIssues: Issue[] = [];
        const startedAt = Date.now();
        const failedFiles: string[] = [];
        let completed = 0;
        const total = files.length;

        let cursor = 0;
        const next = () => {
            if (shouldCancel?.()) return undefined;
            if (cursor >= files.length) return undefined;
            return files[cursor++];
        };

        const worker = async (): Promise<void> => {
            for (let file = next(); file !== undefined; file = next()) {
                let issues: Issue[] = [];
                let errorMsg: string | undefined;
                try {
                    const result = await this.validateLocally({
                        content: file.content,
                        fileName: file.fileName,
                        language: file.language
                    } as ValidationRequest);
                    issues = result.issues || [];
                    if (issues.length > 0) {
                        allIssues.push(...issues);
                    }
                } catch (err: any) {
                    errorMsg = err?.message || 'unknown error';
                    failedFiles.push(file.fileName);
                    console.error(`[LocalAIClient] Multi-file: failed for ${file.fileName}: ${errorMsg}`);
                }
                completed++;
                if (onFileComplete) {
                    try {
                        onFileComplete({ file, issues, error: errorMsg, completed, total });
                    } catch (cbErr) {
                        console.error('[LocalAIClient] onFileComplete callback threw:', cbErr);
                    }
                }
            }
        };

        await Promise.all(Array.from({ length: Math.min(concurrency, files.length) }, () => worker()));

        if (failedFiles.length > 0) {
            console.warn(`[LocalAIClient] Multi-file: ${failedFiles.length}/${files.length} files failed`);
        }

        return {
            issues: allIssues,
            rawIssues: [],
            metadata: {
                validatorVersion: 'Local-AI-1.0',
                executionTime: Date.now() - startedAt,
                validatorsUsed: [`local-${this.provider}`]
            }
        };
    }

    private async callApi(system: string, user: string): Promise<string> {
        if (this.provider === 'openrouter') {
            return this.callOpenRouter(system, user);
        } else if (this.provider === 'openai') {
            return this.callOpenAI(system, user);
        } else if (this.provider === 'anthropic') {
            return this.callAnthropic(system, user);
        }
        throw new Error(`Provider ${this.provider} not supported for local validation yet.`);
    }

    private async callOpenRouter(system: string, user: string): Promise<string> {
        const resp = await axios.post('https://openrouter.ai/api/v1/chat/completions', {
            model: this.model,
            messages: [
                { role: 'system', content: system },
                { role: 'user', content: user }
            ],
            response_format: { type: 'json_object' },
            // Cap output length only — reasoning stays ON. A/B test on the same
            // file showed reasoning-off inflates the false-positive rate:
            //   20 issues (2 major / 13 info) with reasoning off
            //   16 issues (7 major / 4 info) with reasoning on
            // The info padding IS the noise the user complained about.
            max_tokens: 6000,
        }, {
            headers: {
                'Authorization': `Bearer ${this.apiKey}`,
                'HTTP-Referer': 'https://villacode.site',
                'X-Title': 'Villa Code Extension'
            },
            timeout: 120000 // hard cap so a hung provider can't wedge the chat
        });
        const content = resp.data.choices[0].message.content;
        // Attach real usage to the resolved result via a side channel the
        // caller can read (see validateLocally).
        const usage = resp.data.usage || {};
        this.lastUsage = {
            inputTokens: usage.prompt_tokens || 0,
            outputTokens: usage.completion_tokens || 0,
        };
        return content;
    }

    private lastUsage: { inputTokens: number; outputTokens: number } | null = null;

    private consumeUsage(): { inputTokens?: number; outputTokens?: number } {
        const u = this.lastUsage;
        this.lastUsage = null;
        return u ? { inputTokens: u.inputTokens, outputTokens: u.outputTokens } : {};
    }

    private async callOpenAI(system: string, user: string): Promise<string> {
        const resp = await axios.post('https://api.openai.com/v1/chat/completions', {
            model: this.model,
            messages: [
                { role: 'system', content: system },
                { role: 'user', content: user }
            ],
            response_format: { type: 'json_object' },
            max_tokens: 6000
        }, {
            headers: { 'Authorization': `Bearer ${this.apiKey}` },
            timeout: 120000
        });
        return resp.data.choices[0].message.content;
    }

    private async callAnthropic(system: string, user: string): Promise<string> {
        // Anthropic uses a different structure and doesn't support json_object mode as cleanly via REST
        const resp = await axios.post('https://api.anthropic.com/v1/messages', {
            model: this.model,
            max_tokens: 4096,
            system: system,
            messages: [{ role: 'user', content: user }]
        }, {
            headers: {
                'x-api-key': this.apiKey,
                'anthropic-version': '2023-06-01',
                'content-type': 'application/json'
            },
            timeout: 120000
        });
        return resp.data.content[0].text;
    }

    private buildPrompt(request: ValidationRequest, sliceStartLine?: number, sliceEndLine?: number): string {
        const lines = (request.content || '').split('\n').length;
        // No truncation — every line reaches the model. Files >1000 lines use
        // validateInSlices (overlapping chunks) so each slice stays small.
        const body = request.content || '';
        const rangeNote = sliceStartLine && sliceEndLine
            ? `\nThis snippet shows LINES ${sliceStartLine}-${sliceEndLine} of the file. Report each issue's line as an OFFSET within this snippet (line 1 = the first line shown), NOT the absolute file line.`
            : '';
        return `Review file "${request.fileName}" (${request.language}, ${lines} lines).${rangeNote}

STRICT OUTPUT RULES (violating these will break the response):
- Return ONLY a JSON object. No markdown, no code fences, no preamble.
- Every issue message: ONE sentence, under 140 characters.
- fixSuggestion: under 100 characters.
- Report every genuine issue you find. Do NOT pad with fabricated issues, but do NOT omit real issues you are reasonably confident about.

Focus on issues that matter. Ignore opinion and style. Prioritise:
1. Security (SQL injection, XSS, auth bypass, hardcoded secrets, path traversal)
2. Logic bugs (off-by-one, null pointer, race, state machine, infinite loop)
3. Data integrity (unvalidated input, unsafe deserialisation, data loss)
4. API / contract breaks (wrong return type, missing error handling)
5. Performance (N+1 query, O(n^2) hot path, blocking I/O in async, memory leak)
6. Error handling (swallowed exceptions, silent failure, no recovery path)

\`\`\`${request.language}
${body}
\`\`\`

Each issue: {severity, message, line, fixSuggestion, confidence, category}.
severity: critical > major > minor > info. confidence: verified/confirmed/likely/speculative.
category: security/bug/api/performance/error_handling/data_integrity/style.
Be honest about what you cannot verify statically.`;
    }

    private parseResponse(content: string, fileName: string): ValidationResult {
        // 1) Full strict parse first.
        try {
            const jsonMatch = content.match(/\{[\s\S]*\}/);
            const jsonStr = jsonMatch ? jsonMatch[0] : content;
            const parsed = JSON.parse(jsonStr);

            const issues: Issue[] = (parsed.issues || []).map((i: any) => ({
                ...i,
                fileName,
                range: i.range || {
                    startLine: i.line || 1,
                    startCol: i.column || 1,
                    endLine: i.line || 1,
                    endCol: (i.column || 1) + 10
                }
            }));

            return {
                issues,
                rawIssues: [],
                metadata: {
                    validatorVersion: 'Local-AI-1.0',
                    executionTime: 0,
                    validatorsUsed: [`local-${this.provider}`]
                }
            };
        } catch (e: any) {
            // 2) Salvage truncated output: the model can hit max_tokens mid-array
            // on large files. Extract every complete issue object we can find.
            const salvaged: Issue[] = [];
            const re = /\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g;
            let m: RegExpExecArray | null;
            while ((m = re.exec(content)) !== null) {
                try {
                    const obj = JSON.parse(m[0]);
                    if (obj && typeof obj === 'object' && (obj.message || obj.severity)) {
                        salvaged.push({
                            ...obj,
                            fileName,
                            range: obj.range || {
                                startLine: obj.line || 1,
                                startCol: obj.column || 1,
                                endLine: obj.line || 1,
                                endCol: (obj.column || 1) + 10
                            }
                        });
                    }
                } catch { /* skip malformed fragment */ }
            }
            if (salvaged.length > 0) {
                return {
                    issues: salvaged,
                    rawIssues: [],
                    metadata: {
                        validatorVersion: 'Local-AI-1.0',
                        executionTime: 0,
                        validatorsUsed: [`local-${this.provider}`]
                    }
                };
            }
            console.error('[LocalAIClient] Failed to parse AI response:', content);
            // Preserve the original error message so callers can distinguish a malformed
            // AI response from a network failure instead of losing the details.
            throw new Error(`AI returned an invalid response format: ${e?.message || e}`);
        }
    }
}
