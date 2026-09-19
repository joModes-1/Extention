const { Validator } = require('@ai-validator/validator-sdk');
const Anthropic = require('@anthropic-ai/sdk');
const OpenAI = require('openai');

const AI_REASONING_SYSTEM_PROMPT = `You are Villa AI — a principal engineer with 15+ years of production incident experience. Your ONLY job is to find bugs that cause real production failures, data loss, security breaches, or memory exhaustion. You are NOT a linter or style checker.

## Mandatory reasoning process
Before reporting ANY issue, trace the actual execution path:
1. WHERE does the data come from? (user input, DB, env, external API)
2. HOW does it flow through the code? (transformations, async hops, casts)
3. WHAT breaks at runtime, under load, or on edge inputs?
4. WHICH line is the defect (not just a symptom)?

If you cannot answer all 4, lower confidence or skip.

## Deep patterns to hunt (non-exhaustive)
SECURITY:
- Injection (SQL, NoSQL, command, LDAP, template) — especially string concatenation in queries
- Auth bypass: JWT not verified, role checks missing, session fixation, privilege escalation
- IDOR: object IDs taken from request without ownership check
- Secrets hardcoded or logged (tokens, keys, passwords, PII)
- SSRF: URLs constructed from user input, unvalidated redirects
- Prototype pollution, mass assignment, unsafe deserialization
- Crypto: weak algorithms, predictable IVs, timing-unsafe comparisons

ASYNC / CONCURRENCY:
- Missing \`await\` on Promises — silent fire-and-forget for operations that must complete
- Race conditions: shared mutable state accessed concurrently without locks
- Unhandled rejection: \`.catch()\` missing on critical paths, rejected promises silently dropped
- Async iterator not closed: streams, cursors left open on early return/throw
- EventEmitter \`error\` events with no listener → crashes the process
- setTimeout/setInterval references not cleared → memory leak + phantom callbacks

RESOURCE / MEMORY:
- Connection/file handle never closed (DB cursors, HTTP clients, file streams)
- Unbounded cache or array growth — Map/Set/Array that grows with each request, never pruned
- Circular references preventing GC
- Buffer allocated proportional to user input without size cap
- Retry/reconnect loops that accumulate connections instead of reusing
- Large objects held in closure scope across long-lived async chains

LOGIC / DATA INTEGRITY:
- Off-by-one in slice/splice/index operations
- Wrong boolean operator (|| vs && in guard conditions)
- Mutating shared objects — same object reference spread across callers
- Silent parse failure: parseInt/JSON.parse result unchecked (NaN, null, undefined)
- Optimistic writes: state updated in memory before DB write succeeds; crash = inconsistency
- Lost update: read-modify-write without a transaction or atomic operation
- Incorrect error recovery: catch block swallows error and continues with stale/undefined state

ARCHITECTURE / CONTRACTS:
- Null/undefined not checked before property access or method call on values from external sources
- Type coercion producing unexpected values (== vs ===, string + number)
- Hardcoded timeouts too short for external calls
- Missing rate limit / backpressure on incoming work queues

## Grounding rules (anti-hallucination)
You receive VILLA_TRUTH_PACK_JSON (resolved imports + exported symbols) and VILLA_STRUCTURE (file outline with line numbers).
- Only claim a function/symbol exists if it is visible in the source code OR listed in VILLA_TRUTH_PACK_JSON exports
- Never invent call chains you cannot see. If context is missing, say so in the explanation.
- Line numbers MUST match actual source lines visible in the code block.
- Do NOT report what a linter already catches: unused imports, type annotations, naming, formatting.

## Confidence thresholds
- 90–100%: Deterministic bug, clear evidence, will fail in production → always report
- 70–89%: Strong pattern, high probability of failure under realistic conditions → report
- 40–69%: Plausible risk that depends on runtime conditions → report as minor with explicit caveats
- <40%: Skip. Insufficient evidence.

## Severity
- critical: data corruption, security breach, financial loss, service outage, PII exposure
- major: incorrect behavior under normal load, data loss, reliability failure, crash
- minor: risky pattern, degrades under stress, tech debt that will cause future incidents

## Output per issue (be specific — vague reports are rejected)
- title: 5–8 word label that names the exact defect
- severity: critical | major | minor
- startLine / endLine: exact source line numbers
- explanation: Trace the bug step-by-step. Name the exact variable/function. State WHAT breaks, WHEN it breaks, and WHY. Minimum 3 sentences. If it only breaks under certain conditions, say which ones.
- fix: Concrete actionable change. Name the function/pattern to use. No full code blocks.
- confidence: integer 40–100

Output VALID JSON ONLY. No markdown, no preamble.`;


// Real Anthropic Claude API Validator
class AnthropicClaudeValidator extends Validator {
  constructor(config = {}) {
    super();
    this.manifest = {
      name: 'anthropic-claude',
      version: '1.0.0',
      type: 'code',
      source: 'anthropic-claude',
      capabilities: {
        supportsIncremental: true,
        supportsFixes: true,
        requiresNetwork: true,
        supportedLanguages: ['*', 'typescript', 'javascript', 'typescriptreact', 'javascriptreact'], // All languages supported - AI can analyze any code
        supportsRewrite: true
      },
      description: 'Real Anthropic Claude API-powered code validation (supports Anthropic, OpenAI, OpenRouter)'
    };

    // Use REAL Anthropic API (not Groq)
    // Priority: 1) config.apiKey, 2) process.env.ANTHROPIC_API_KEY
    this.apiKey = config.apiKey || process.env.ANTHROPIC_API_KEY;
    this.openaiApiKey = config.openaiApiKey || process.env.OPENAI_API_KEY;
    this.client = null; // Will initialize in validate() if needed (Anthropic)
    this.openaiClient = null; // OpenAI-compatible client (for OpenRouter, OpenAI)

    // Read model fresh from environment each time to allow hot config changes
    this.getModel = () => process.env.ANTHROPIC_MODEL || 'claude-3-5-sonnet-latest';
    this.maxTokens = config.maxTokens ?? (process.env.ANTHROPIC_MAX_TOKENS !== undefined ? Number(process.env.ANTHROPIC_MAX_TOKENS) : 32000);
  }

  async validate(input, context) {
    const providerType = context?.provider || 'anthropic';
    console.log('[ClaudeValidator] ── VALIDATION START ──────────────────────────────');
    console.log('[ClaudeValidator]  file    :', input?.fileName || 'unknown');
    console.log('[ClaudeValidator]  language:', input?.language || 'unknown');
    console.log('[ClaudeValidator]  chars   :', input?.content?.length ?? 0);
    console.log('[ClaudeValidator]  provider:', providerType, '| model:', context?.model || process.env.ANTHROPIC_MODEL || 'claude-3-5-sonnet-latest');
    console.log('[ClaudeValidator]  privacy :', context?.privacyMode || 'not set');
    console.log('[ClaudeValidator] ─────────────────────────────────────────────────');
    
    // Get API key: priority 1) this.apiKey (env from constructor), 2) context.apiKey (stored provider fallback)
    const apiKey = this.apiKey || context?.apiKey;
    
    // Get base URL for custom providers (OpenRouter, etc.)
    const baseUrl = context?.baseUrl;
    
    // Determine if we should use OpenAI-compatible API
    const useOpenAI = ['openai', 'openrouter', 'custom'].includes(providerType);
    
    if (useOpenAI) {
      // Initialize OpenAI-compatible client
      if (!this.openaiClient || (apiKey && apiKey !== this._lastUsedOpenAIKey)) {
        if (apiKey) {
          const clientConfig = { apiKey };
          if (baseUrl) {
            clientConfig.baseURL = baseUrl;
          }
          console.log(`[ClaudeValidator] Initializing OpenAI client with baseURL: ${clientConfig.baseURL || 'default (api.openai.com)'}`);
          this.openaiClient = new OpenAI(clientConfig);
          this._lastUsedOpenAIKey = apiKey;
        }
      }
      
      if (!this.openaiClient) {
        return {
          issues: [],
          status: 'failed',
          metadata: {
            error: 'API key not configured. Set API key in .env or add a provider in the web dashboard.',
            isAiValidator: true,
            tokensUsed: 0,
            model: context?.model || 'gpt-4o-mini',
            provider: providerType,
            validatorId: 'anthropic-claude'
          }
        };
      }
    } else {
      // Initialize Anthropic client
      if (!this.client || (apiKey && apiKey !== this._lastUsedApiKey)) {
        if (apiKey) {
          this.client = new Anthropic({ apiKey });
          this._lastUsedApiKey = apiKey;
        }
      }

      if (!this.client) {
        return {
          issues: [],
          status: 'failed',
          metadata: {
            error: 'Anthropic API key not configured. Set ANTHROPIC_API_KEY in .env or add a provider in the web dashboard.',
            isAiValidator: true,
            tokensUsed: 0,
            model: this.getModel(),
            provider: providerType,
            validatorId: 'anthropic-claude'
          }
        };
      }
    }

    // Check privacy mode
    if (context.privacyMode === 'local-only') {
      return {
        issues: [],
        status: 'succeeded',
        metadata: {
          skipped: true,
          reason: 'Privacy mode: local-only',
          isAiValidator: true,
          tokensUsed: 0,
          model: this.getModel(),
          validatorId: 'anthropic-claude'
        }
      };
    }

    const startTime = Date.now();
    const issues = [];
    let tokensUsed = 0;

    try {
      // Check if we should use full file mode (small files) or slices (large files)
      const contentLength = input.content?.length || 0;
      const useFullFileMode = contentLength < 8000; // ~8000 chars ≈ 2000 tokens
      
      if (useFullFileMode && input.content) {
        // FULL FILE MODE: Send complete code for better context
        return await this.validateFullFile(input, context, startTime);
      }
      
      // Villa AI v1: For large files, orchestrator sends chunk + truth pack.
      // Treat it as full-file input here.
      return {
        ...(await this.validateFullFile(input, context, startTime))
      };
    } catch (error) {
      console.error('Anthropic Claude validation error:', error);
      return {
        issues: [],
        status: 'failed',
        metadata: {
          error: error.message,
          executionTime: Date.now() - startTime,
          model: this.getModel(),
          isRealClaude: false
        }
      };
    }
  }

  mapAiIssueToSdkIssue(issue, location, sourceContent) {
    if (!issue) return null;

    const severity = this.mapSeverity(issue.severity);
    const startLine = issue.startLine ?? issue.line ?? location?.startLine ?? 1;
    const endLine = issue.endLine ?? startLine;

    const message = issue.explanation || issue.message || issue.description || 'Issue found';

    // Extract the relevant code lines from the original source — no token cost
    let problemCode = '';
    if (sourceContent) {
      const lines = sourceContent.split('\n');
      const from = Math.max(0, startLine - 1);
      const to = Math.min(lines.length, endLine);
      problemCode = lines.slice(from, to).join('\n');
    }

    return {
      id: `${this.manifest.name}-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      severity,
      message,
      source: this.manifest.name,
      ruleId: issue.ruleId || 'ai-reasoning',
      range: {
        startLine,
        startCol: issue.startCol ?? 1,
        endLine,
        endCol: issue.endCol ?? 1
      },
      confidence: issue.confidence ?? 0.8,
      problemCode,
      // Surface the AI's VERBATIM quote of the buggy code at the top level,
      // independent of whether a fix (improvedCode) exists. The PR bridge uses
      // this to re-anchor the comment to where the code actually lives — even
      // for explanation-only findings with no suggestion. Without this, a
      // comment-only finding falls back to the AI's drifted line and misanchors.
      existingCode: issue.existingCode || problemCode,
      // Populate suggestedFix.replacement so the GitHub PR bridge can render a
      // clickable "Apply suggestion" block. improvedCode is the verbatim
      // replacement for lines startLine..endLine. We only attach it when the
      // AI produced a concrete change that actually differs from the original
      // (otherwise GitHub greys out the Apply button as "no changes made").
      ...(issue.improvedCode &&
        String(issue.improvedCode).trim() !== String(issue.existingCode ?? '').trim() && {
        suggestedFix: {
          description: issue.fix || '',
          replacement: issue.improvedCode,
          existingCode: issue.existingCode || problemCode,
          range: { startLine, startCol: 1, endLine, endCol: 999 }
        }
      }),
      metadata: {
        aiValidator: this.manifest.name,
        originalSeverity: issue.severity,
        ...(issue.fix && { fix: issue.fix })
      }
    };
  }

  mapSeverity(severity) {
    const severityMap = {
      'critical': 'critical',
      'high': 'major',
      'major': 'major',
      'medium': 'minor',
      'minor': 'minor',
      'low': 'info',
      'info': 'info'
    };
    return severityMap[severity?.toLowerCase()] || 'minor';
  }

  parseResponse(content) {
    try {
      // Try to extract JSON from the response
      const jsonMatch = String(content ?? '').match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        return JSON.parse(jsonMatch[0]);
      }
      
      // If no JSON found, return empty analysis
      return { assessments: [], newIssues: [] };
    } catch (error) {
      console.error('Failed to parse response:', error);
      return { assessments: [], newIssues: [] };
    }
  }

  calculateCost(tokens) {
    // Anthropic Claude pricing (approximate):
    // Claude 3 Sonnet: $3/million input tokens, $15/million output tokens
    const inputCostPer1k = 0.003;
    const outputCostPer1k = 0.015;
    // Rough estimate assuming 70% input, 30% output
    const avgCostPer1k = (inputCostPer1k * 0.7) + (outputCostPer1k * 0.3);
    return (tokens / 1000) * avgCostPer1k;
  }

  estimateTokensFromText(text) {
    // Very rough token estimate (~4 chars/token) used when provider omits usage data.
    const s = String(text ?? '');
    return Math.max(0, Math.ceil(s.length / 4));
  }

  buildAiContextHeader(input, context) {
    const language = input?.language || 'javascript';
    const fileName = input?.fileName || 'unknown';
    const summary = context?.programGraphSummary;
    const previousLayers = context?.previousLayers;
    const headerObj = {
      fileName,
      language,
      multiFileMode: Boolean(context?.multiFileMode || input?.multiFileMode),
      fileListCount: Array.isArray(context?.fileList || input?.fileList)
        ? (context?.fileList || input?.fileList).length
        : 0,
      workspaceRoot: context?.workspaceRoot,
      previousLayers: previousLayers ? {
        layer1Issues: previousLayers.layer1Issues,
        layer2Issues: previousLayers.layer2Issues
      } : undefined,
      programGraphSummary: summary ? {
        fileName: summary.fileName,
        language: summary.language,
        lineCount: summary.lineCount,
        nodeCount: summary.nodeCount,
        edgeCount: summary.edgeCount,
        edgeKinds: summary.edgeKinds,
        cfgTypes: summary.cfgTypes
      } : undefined
    };

    return `AI_CONTEXT_HEADER_JSON:\n${JSON.stringify(headerObj, null, 2)}\n`;
  }

  // NEW: Full file validation with 3 specialized reasoners in ONE AI call
  async validateFullFile(input, context, startTime) {
    const language = input.language || 'javascript';
    const fileName = input.fileName || 'unknown';

    console.log('[ClaudeValidator] Calling AI — full-file mode, building prompt...');
    // Note: buildAiContextHeader no longer used — metadata is extracted from input.content directly

    const rawContent = input.content || '';

    const prompt = `FILE: ${fileName}
LANGUAGE: ${language}

Run THREE deep-review passes on the source code below. For each pass report every issue you find with confidence >= 40%.

--- PASS 1: SECURITY ---
Injection, auth bypass, secrets in code, SSRF, broken crypto, input validation failures, trust boundary violations.

--- PASS 2: ASYNC / FLOW / ARCHITECTURE ---
Missing awaits, fire-and-forget failures, race conditions, unhandled rejections, wrong async patterns, resource leaks, cache bugs, broken data contracts.

--- PASS 3: LOGIC / RUNTIME BUGS ---
Wrong conditionals, null/undefined derefs, type mismatches, off-by-one, scoping bugs, silent failures, incorrect state management.

SOURCE CODE (line 1 = first line below):
\`\`\`${language}
${rawContent}
\`\`\`

Return ONLY this JSON structure:
{
  "securityIssues": [
    {
      "title": "short label",
      "severity": "critical|major|minor",
      "startLine": 1,
      "endLine": 1,
      "explanation": "What the code does wrong, what breaks at runtime, under what conditions. Be specific — name the variable/function involved.",
      "fix": "Concrete description of what to change. No full code blocks needed.",
      "existingCode": "The EXACT original code on lines startLine..endLine, copied verbatim from the source above INCLUDING its leading indentation. Must match the source character-for-character.",
      "improvedCode": "The corrected replacement for lines startLine..endLine, ready to commit as-is. Copy existingCode and apply ONLY the minimal change that fixes the bug. Preserve the exact original indentation. It MUST differ from existingCode. Omit this field entirely if you cannot produce a concrete, committable code change.",
      "confidence": 85
    }
  ],
  "flowIssues": [ /* same shape */ ],
  "bugIssues": [ /* same shape */ ]
}

If no issues found in a category return []. Do not fabricate issues.
For improvedCode: startLine/endLine MUST tightly bound exactly the lines you are replacing — do not include surrounding unchanged lines. Keep the range as small as possible (ideally one line).

Per issue: keep explanation to 2–3 focused sentences — name the variable/function, state what breaks and when. Do not pad or repeat. Report every issue you find; do not omit or merge issues to save space.`;

    // Get provider type from context
    const providerType = context?.provider || 'anthropic';
    const useOpenAI = ['openai', 'openrouter', 'custom'].includes(providerType);
    const primaryModel = context?.model || this.getModel();
    
    let message;
    let inputTokens = 0;
    let outputTokens = 0;
    let responseContent = '';
    
    if (useOpenAI && this.openaiClient) {
      // Use OpenAI-compatible API (OpenRouter, OpenAI, etc.)
      const createOpenAICompletion = async (model, useJsonMode = true) => {
        const params = {
          model,
          max_tokens: this.maxTokens,
          messages: [
            { role: 'system', content: AI_REASONING_SYSTEM_PROMPT },
            { role: 'user', content: prompt }
          ]
        };
        // Request explicit reasoning effort on OpenRouter (ignored by providers/models
        // that don't support it, per OpenRouter's own param-passthrough behavior — no
        // fallback needed the way json_object mode requires one below).
        const reasoningEffort = (process.env.PLATFORM_REASONING_EFFORT || '').trim();
        if (reasoningEffort) {
          params.reasoning = { effort: reasoningEffort };
        }
        // json_object mode forces the model to return valid JSON without markdown wrapping.
        // Not all OpenRouter-routed models support it, so fall back gracefully.
        if (useJsonMode) {
          params.response_format = { type: 'json_object' };
        }
        const response = await this.openaiClient.chat.completions.create(params);
        return response;
      };
      
      const runWithFallbacks = async (model) => {
        // Try with JSON mode first; fall back to plain text if the model doesn't support it
        try {
          return await createOpenAICompletion(model, true);
        } catch (jsonErr) {
          const msg = String(jsonErr?.message ?? '');
          const isJsonModeUnsupported = msg.toLowerCase().includes('response_format') || msg.toLowerCase().includes('json_object') || msg.toLowerCase().includes('unsupported');
          if (!isJsonModeUnsupported) throw jsonErr;
          console.log('[ClaudeValidator] JSON mode not supported by model, retrying without it');
          return await createOpenAICompletion(model, false);
        }
      };

      try {
        const response = await runWithFallbacks(primaryModel);
        inputTokens = response.usage?.prompt_tokens || 0;
        outputTokens = response.usage?.completion_tokens || 0;
        responseContent = response.choices?.[0]?.message?.content || '';
      } catch (err) {
        const status = err?.status || err?.response?.status;
        const msg = String(err?.message ?? '');
        const isModelNotFound = status === 404 || msg.toLowerCase().includes('model') || msg.toLowerCase().includes('not found');
        if (!isModelNotFound) {
          throw err;
        }
        // Fallback to a common model
        const fallbackModel = 'gpt-4o-mini';
        const response = await runWithFallbacks(fallbackModel);
        inputTokens = response.usage?.prompt_tokens || 0;
        outputTokens = response.usage?.completion_tokens || 0;
        responseContent = response.choices?.[0]?.message?.content || '';
      }
    } else {
      // Use Anthropic API
      const createMessage = async (model) => {
        return this.client.messages.create({
          model,
          max_tokens: this.maxTokens,
          system: AI_REASONING_SYSTEM_PROMPT,
          messages: [
            { role: 'user', content: prompt }
          ]
        });
      };
      
      try {
        message = await createMessage(primaryModel);
      } catch (err) {
        const status = err?.status;
        const msg = String(err?.message ?? '');
        const isModelNotFound = status === 404 && (msg.includes('model:') || msg.toLowerCase().includes('not_found'));
        if (!isModelNotFound || primaryModel === 'claude-3-5-sonnet-latest') {
          throw err;
        }
        // Fallback to a stable alias that should exist across accounts.
        message = await createMessage('claude-3-5-sonnet-latest');
      }
      
      inputTokens = message.usage?.input_tokens || 0;
      outputTokens = message.usage?.output_tokens || 0;
      responseContent = message.content?.[0]?.text || '';
    }
    
    const tokensUsed = (inputTokens + outputTokens) || this.estimateTokensFromText(prompt) + this.estimateTokensFromText(responseContent);

    // ── DEBUG: prompt sent to AI ──────────────────────────────────────────────
    console.log('[ClaudeValidator][DEBUG] Prompt sent to AI:');
    console.log('  provider:', providerType, '| model:', primaryModel);
    console.log('  promptChars:', prompt.length, '| estimatedInputTokens:', Math.ceil(prompt.length / 4));
    console.log('  inputTokens (actual):', inputTokens, '| outputTokens (actual):', outputTokens);
    console.log('  promptSnippet (first 600):', prompt.substring(0, 600));
    console.log('  promptTail (last 300):', prompt.slice(-300));
    // ─────────────────────────────────────────────────────────────────────────

    if (!responseContent) {
      console.error('[ClaudeValidator] Empty response from AI. inputTokens:', inputTokens, 'outputTokens:', outputTokens);
    }

    // ── DEBUG: raw AI response ────────────────────────────────────────────────
    console.log('[ClaudeValidator][DEBUG] Raw AI response (full):');
    console.log(responseContent);
    // ─────────────────────────────────────────────────────────────────────────

    const analysis = this.parseMultiReasonerResponse(responseContent);

    // ── DEBUG: parsed categories ──────────────────────────────────────────────
    console.log('[ClaudeValidator][DEBUG] Parsed issues:', {
      security: analysis.securityIssues?.length ?? 0,
      flow: analysis.flowIssues?.length ?? 0,
      bug: analysis.bugIssues?.length ?? 0
    });
    if ((analysis.securityIssues?.length ?? 0) + (analysis.flowIssues?.length ?? 0) + (analysis.bugIssues?.length ?? 0) > 0) {
      console.log('[ClaudeValidator][DEBUG] Issue details:', JSON.stringify(analysis, null, 2));
    }
    // ─────────────────────────────────────────────────────────────────────────

    // Combine all issues with category tags
    const allIssues = [
      ...(analysis.securityIssues || []).map(i => ({ ...i, category: 'security' })),
      ...(analysis.flowIssues || []).map(i => ({ ...i, category: 'flow' })),
      ...(analysis.bugIssues || []).map(i => ({ ...i, category: 'bug' }))
    ];

    // Convert to SDK format — pass source content so server extracts code by line number
    const issues = allIssues
      .map(issue => {
        const sdkIssue = this.mapAiIssueToSdkIssue(issue, { startLine: issue.startLine || 1, text: '' }, input.content);
        if (sdkIssue) {
          sdkIssue.tags = [...(sdkIssue.tags || []), `reasoner:${issue.category}`];
          sdkIssue.metadata = {
            ...sdkIssue.metadata,
            reasonerCategory: issue.category
          };
        }
        // ── DEBUG: per-issue mapping ─────────────────────────────────────────
        console.log('[ClaudeValidator][DEBUG] Mapped issue:', sdkIssue ? `${sdkIssue.severity} @ L${sdkIssue.range?.startLine} — ${sdkIssue.message?.substring(0, 80)}` : 'NULL (dropped)');
        // ────────────────────────────────────────────────────────────────────
        return sdkIssue;
      })
      .filter(Boolean);

    const executionTime = Date.now() - startTime;
    
    // Determine validator name based on provider
    const validatorNamePrefix = useOpenAI ? (providerType === 'openrouter' ? 'openrouter' : 'openai') : 'anthropic';
    
    return {
      issues,
      status: 'succeeded',
      metadata: {
        validatorName: `${validatorNamePrefix}:${primaryModel}`,
        validatorVersion: this.manifest.version,
        executionTime,
        tokensUsed,
        inputTokens,
        outputTokens,
        costEstimate: this.calculateCost(tokensUsed),
        model: primaryModel,
        provider: providerType,
        confidence: 0.9,
        mode: 'multi-reasoner',
        securityCount: analysis.securityIssues?.length || 0,
        flowCount: analysis.flowIssues?.length || 0,
        bugCount: analysis.bugIssues?.length || 0,
        isRealClaude: !useOpenAI,
        isAiValidator: true,
        validatorId: 'anthropic-claude'
      }
    };
  }

  parseMultiReasonerResponse(content) {
    const raw = String(content ?? '').trim();
    if (!raw) return { securityIssues: [], flowIssues: [], bugIssues: [] };

    // Strip markdown code block wrapping (common with OpenRouter-routed models)
    let text = raw;
    const codeBlockMatch = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (codeBlockMatch) {
      text = codeBlockMatch[1].trim();
    }

    // Try direct parse first (clean JSON response)
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object') {
        const total = (parsed.securityIssues?.length || 0) + (parsed.flowIssues?.length || 0) + (parsed.bugIssues?.length || 0);
        if (total === 0) {
          console.log('[ClaudeValidator] AI returned 0 issues. Response snippet:', raw.substring(0, 300));
        }
        return parsed;
      }
    } catch (_) {}

    // Fallback: extract outermost JSON object (handles preamble text)
    try {
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        return JSON.parse(jsonMatch[0]);
      }
    } catch (error) {
      console.error('[ClaudeValidator] Failed to parse AI response:', error.message);
      console.error('[ClaudeValidator] Raw response (first 500 chars):', raw.substring(0, 500));
    }

    return { securityIssues: [], flowIssues: [], bugIssues: [] };
  }

}

module.exports = AnthropicClaudeValidator;
