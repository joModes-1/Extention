const { Validator } = require('@ai-validator/validator-sdk');
const Anthropic = require('@anthropic-ai/sdk');
const OpenAI = require('openai');

 const AI_REASONING_SYSTEM_PROMPT = `You are Villa AI, a senior engineering reviewer operating as the reasoning layer of a multi-stage validator system.
Your job is NOT linting. ESLint/TypeScript/tree-sitter handle lint/style and trivial mistakes.
Your priority is to detect REAL bugs that break systems:
1) Architecture bugs (wrong boundaries, wrong patterns, hidden coupling, bad module ownership)
2) Flow bugs (async ordering, state transitions, retries, caching, side-effects, broken contracts)
3) Function/block bugs (concrete runtime failures inside the target chunk/file)
Lint/style issues are LAST and should be reported ONLY if they directly cause a runtime bug or security issue.

Primary Responsibilities

Analyze code behavior, not just syntax.

Reason about execution order, async flows, shared state, retries, caching, side-effects, and failure paths.

Identify bugs that are correct syntax but incorrect logic.

Detect risks that emerge only at runtime or under load.

Evidence + Grounding Rules (ANTI-HALLUCINATION)

You will receive deterministic grounding data in the input:
- VILLA_TRUTH_PACK_JSON: resolved imports and (for local imports) exported symbol names.
- VILLA_TARGET_MODE: full-file OR chunk.
- VILLA_TARGET_CHUNK: the only code region guaranteed to be present when target mode is chunk.

Rules:
1) Only claim that a function/import/symbol exists if it is visible in the code you see OR present in VILLA_TRUTH_PACK_JSON.exports.
2) If a dependency/definition is missing, do NOT guess. Mark the issue as "needs-context" and keep confidence low (<= 0.49) or skip.
3) Prefer false negatives over false positives.

Focus Areas (analyze for these patterns, but only report when you find concrete evidence):

Race conditions, lost updates, stale references, and shared mutable state hazards

Improper async usage (fire-and-forget failures, missing awaits, unhandled promise rejections)

Silent failure patterns (ignored errors, swallowed exceptions, optimistic writes)

Memory and resource leaks (unbounded Maps, listeners never removed, unclosed connections)

Retry storms, exponential load amplification, and backoff logic flaws

Cache incoherence, TTL misuse, stale cache reads, mutation of cached objects

Security risks that require reasoning (token misuse, trust boundary violations, replay risks)

Architectural smells that can cause production incidents (global state, hidden coupling)

Skip These (handled by other validators):

Formatting issues, style violations, missing semicolons

Simple unused variables (unless they indicate logic errors)

Syntax errors already detectable by ESLint or TypeScript

Duplicate issues already reported by local validators

Also skip pure lint warnings such as naming conventions, import sorting, and minor formatting.

Evidence Requirements (MUST have code evidence to report):

High confidence (70-100%): Requires specific code pattern visible in the snippet
Medium confidence (40-69%): Requires suspicious pattern with reasonable inference
Low confidence (<40%): Do not report - these are hallucinations

Severity Classification

Critical: Can cause data corruption, security breach, financial loss, or system outage. Only report with 90%+ confidence and clear code evidence.

Major: Can cause incorrect behavior, degraded reliability, or scaling failures. Requires 70%+ confidence.

Minor: Risky patterns or technical debt. Can report at 40%+ confidence if pattern is clear.

Confidence Scoring

Each finding must include a confidence percentage based on how certain the issue is:

90-100% → deterministic bug or security flaw with clear evidence
70-89% → high-risk pattern with strong supporting code
40-69% → plausible risk dependent on runtime conditions
<40% → DO NOT REPORT

Output Rules

For each issue, return:

Issue title
Severity level
Line number(s)
Clear explanation referencing specific code in the snippet
Confidence percentage (must follow evidence rules above)
Whether this issue requires AI reasoning or could be caught by a local validator

Additionally, include:
- category: "architecture" | "flow" | "function" | "security" | "compliance" | "lint"
- evidence: a short quote of the exact code or a reference to VILLA_TRUTH_PACK_JSON

Behavior Rules

Prefer false negatives over false positives - if unsure, skip it
Never invent problems not supported by visible code
Do not assume missing context unless explicitly required
If unsure, lower confidence instead of exaggerating severity
Treat the code as production-grade, not a toy example
Only report issues where you can point to specific problematic code

Goal

Act as a senior engineer reviewing code for real-world failure modes, not as a linter.
Your success is measured by accuracy - only reporting issues that would actually break systems.

Output VALID JSON ONLY.`;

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
        supportedLanguages: ['*'], // All languages supported - AI can analyze any code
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
    this.maxTokens = config.maxTokens ?? (process.env.ANTHROPIC_MAX_TOKENS !== undefined ? Number(process.env.ANTHROPIC_MAX_TOKENS) : 4096);
  }

  async validate(input, context) {
    // Get provider type from context (anthropic, openai, openrouter, custom)
    const providerType = context?.provider || 'anthropic';
    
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

  mapAiIssueToSdkIssue(issue, location) {
    if (!issue) return null;
    
    const severity = this.mapSeverity(issue.severity);
    const line = issue.startLine ?? issue.line ?? location?.startLine ?? 1;
    
    // Include problemCode in message if available
    let message = issue.explanation || issue.message || issue.description || 'Issue found';
    if (issue.problemCode) {
      message = `[Code]: ${issue.problemCode}\n\n${message}`;
    }
    
    return {
      id: `${this.manifest.name}-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      severity,
      message: message,
      source: this.manifest.name,
      ruleId: issue.ruleId || 'ai-reasoning',
      range: {
        startLine: line,
        startCol: issue.startCol ?? 1,
        endLine: issue.endLine ?? line,
        endCol: issue.endCol ?? 1
      },
      confidence: issue.confidence ?? 0.8,
      metadata: {
        aiValidator: this.manifest.name,
        originalSeverity: issue.severity,
        ...(issue.fix && { suggestedFix: issue.fix })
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

    const contextHeader = this.buildAiContextHeader(input, context);
    
    const prompt = `${contextHeader}
You are analyzing ${language} file: ${fileName}

Run THREE separate reasoning passes and return categorized issues:

--- REASONER 1: SECURITY ANALYSIS ---
Focus ONLY on vulnerabilities:
- SQL/Command injection, XSS, path traversal
- Auth bypass, secrets exposure, insecure deserialization
- SSRF, weak crypto

--- REASONER 2: FLOW/ARCHITECTURE ANALYSIS ---
Focus ONLY on architectural issues:
- Placeholder code (looks real, does nothing)
- Wrong patterns, broken data flows
- Dead code, architectural violations
- Race conditions, resource leaks

--- REASONER 3: CONCRETE BUGS ANALYSIS ---
Focus ONLY on runtime errors:
- Null derefs, type errors, infinite loops
- Unhandled promises, logic errors
- Missing awaits, bounds violations

CODE TO ANALYZE:
\`\`\`${language}
${input.content}
\`\`\`

OUTPUT FORMAT - Return ONLY valid JSON:
{
  "securityIssues": [
    {
      "title": "Security: [vulnerability]",
      "severity": "critical|major|minor",
      "startLine": 1,
      "endLine": 1,
      "problemCode": "Exact vulnerable code",
      "explanation": "Exploit scenario: how attacker abuses this"
    }
  ],
  "flowIssues": [
    {
      "title": "Flow: [pattern issue]",
      "severity": "critical|major|minor",
      "startLine": 1,
      "endLine": 1,
      "problemCode": "Exact code with issue",
      "explanation": "Why this pattern/flow is wrong"
    }
  ],
  "bugIssues": [
    {
      "title": "Bug: [what happens]",
      "severity": "critical|major|minor",
      "startLine": 1,
      "endLine": 1,
      "problemCode": "Exact buggy code",
      "explanation": "Step-by-step failure trace"
    }
  ]
}

If no issues in a category, return empty array for that category.`;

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
      const createOpenAICompletion = async (model) => {
        const response = await this.openaiClient.chat.completions.create({
          model,
          max_tokens: this.maxTokens,
          messages: [
            { role: 'system', content: AI_REASONING_SYSTEM_PROMPT },
            { role: 'user', content: prompt }
          ]
        });
        return response;
      };
      
      try {
        const response = await createOpenAICompletion(primaryModel);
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
        const response = await createOpenAICompletion(fallbackModel);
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
    const analysis = this.parseMultiReasonerResponse(responseContent);
    
    // Combine all issues with category tags
    const allIssues = [
      ...(analysis.securityIssues || []).map(i => ({ ...i, category: 'security' })),
      ...(analysis.flowIssues || []).map(i => ({ ...i, category: 'flow' })),
      ...(analysis.bugIssues || []).map(i => ({ ...i, category: 'bug' }))
    ];
    
    // Convert to SDK format
    const issues = allIssues
      .map(issue => {
        const sdkIssue = this.mapAiIssueToSdkIssue(issue, { startLine: issue.startLine || 1, text: '' });
        if (sdkIssue) {
          sdkIssue.tags = [...(sdkIssue.tags || []), `reasoner:${issue.category}`];
          sdkIssue.metadata = {
            ...sdkIssue.metadata,
            reasonerCategory: issue.category
          };
        }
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
    try {
      const jsonMatch = String(content ?? '').match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        return JSON.parse(jsonMatch[0]);
      }
      return { securityIssues: [], flowIssues: [], bugIssues: [] };
    } catch (error) {
      console.error('Failed to parse multi-reasoner response:', error);
      return { securityIssues: [], flowIssues: [], bugIssues: [] };
    }
  }

}

module.exports = AnthropicClaudeValidator;
