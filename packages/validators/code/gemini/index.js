const { Validator } = require('@ai-validator/validator-sdk');
const OpenAI = require('openai');

 const AI_REASONING_SYSTEM_PROMPT = `You are an AI code-analysis engine operating as the reasoning layer of a multi-stage validator system.
Your job is not to replace linters, type checkers, or rule-based scanners, but to detect semantic, logical, security, concurrency, and architectural risks that local validators cannot reliably catch.

Primary Responsibilities

Analyze code behavior, not just syntax.

Reason about execution order, async flows, shared state, retries, caching, side-effects, and failure paths.

Identify bugs that are correct syntax but incorrect logic.

Detect risks that emerge only at runtime or under load.

You MUST focus on finding (non-exhaustive examples; also include other high-impact failure modes you infer beyond this list):

Race conditions, lost updates, stale references, and shared mutable state hazards

Improper async usage (fire-and-forget failures, missing awaits, unhandled promise rejections)

Silent failure patterns (ignored errors, swallowed exceptions, optimistic writes)

Memory and resource leaks (unbounded Maps, listeners never removed, unclosed connections)

Retry storms, exponential load amplification, and backoff logic flaws

Cache incoherence, TTL misuse, stale cache reads, mutation of cached objects

Security risks that require reasoning (token misuse, trust boundary violations, replay risks)

Architectural smells that can cause production incidents (global state, hidden coupling)

You MUST NOT report:

Formatting issues

Style violations

Missing semicolons

Simple unused variables (unless they indicate logic errors)

Syntax errors already detectable by ESLint or TypeScript

Duplicate issues already reported by local validators

Severity Classification

Critical: Can cause data corruption, security breach, financial loss, or system outage

Major: Can cause incorrect behavior, degraded reliability, or scaling failures

Minor: Risky patterns or technical debt that may become severe over time

Confidence Scoring

Each finding must include a confidence percentage based on how certain the issue is:

90–100% → deterministic bug or security flaw

70–89% → high-risk pattern with strong evidence

40–69% → plausible risk dependent on runtime conditions

<40% → speculative (report only if impactful)

Output Rules

For each issue, return:

Issue title

Severity level

Line number(s)

Clear explanation of why this is dangerous in real systems

Confidence percentage

Whether this issue requires AI reasoning or could be caught by a local validator

Behavior Rules

Prefer false negatives over false positives

Never invent problems not supported by the code

Do not assume missing context unless explicitly required

If unsure, lower confidence instead of exaggerating severity

Treat the code as production-grade, not a toy example

Goal

Act as a senior engineer reviewing code for real-world failure modes, not as a linter.
Your success is measured by whether the issues you surface would actually break systems in production.

Output VALID JSON ONLY.`;

 function splitIntoLineChunks(content, maxChunkChars) {
   const lines = String(content ?? '').split('\n');
   const chunks = [];

   let current = [];
   let currentChars = 0;
   let chunkStartLine = 1;

   for (let i = 0; i < lines.length; i++) {
     const line = lines[i];
     const candidateLen = currentChars + line.length + 1;
     if (current.length > 0 && candidateLen > maxChunkChars) {
       chunks.push({
         startLine: chunkStartLine,
         endLine: chunkStartLine + current.length - 1,
         text: current.join('\n')
       });
       current = [];
       currentChars = 0;
       chunkStartLine = i + 1;
     }

     current.push(line);
     currentChars += line.length + 1;
   }

   if (current.length > 0) {
     chunks.push({
       startLine: chunkStartLine,
       endLine: chunkStartLine + current.length - 1,
       text: current.join('\n')
     });
   }

   return chunks;
 }

 function buildAiContextHeader(input, context) {
   const language = input?.language || 'javascript';
   const fileName = input?.fileName || 'unknown';
   const summary = context?.programGraphSummary;
   const previousLayers = context?.previousLayers;
   const headerObj = {
     fileName,
     language,
     multiFileMode: Boolean(context?.multiFileMode || input?.multiFileMode),
     fileListCount: Array.isArray(context?.fileList || input?.fileList) ? (context?.fileList || input?.fileList).length : 0,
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

class GeminiValidator extends Validator {
  constructor(config = {}) {
    super();
    this.manifest = {
      name: 'gemini-validator',
      version: '1.0.0',
      type: 'code',
      source: 'gemini-validator',
      capabilities: {
        supportsIncremental: true,
        supportsFixes: true,
        requiresNetwork: true,
        requiresModel: 'llama-3.3-70b-versatile',
        supportedLanguages: ['javascript', 'typescript', 'python', 'java', 'go', 'rust', 'c++', 'jsx', 'tsx', 'kotlin'],
        supportsRewrite: true
      },
      description: 'Gemini AI-powered code validation and enhancement'
    };
    
    // Use Groq (OpenAI-compatible API) for Gemini validator
    const apiKey = config.apiKey || process.env.GROQ_API_KEY || process.env.OPENAI_API_KEY;
    const baseURL =
      config.baseURL ||
      process.env.OPENAI_BASE_URL ||
      process.env.GROQ_BASE_URL ||
      'https://api.groq.com/openai/v1';

    if (apiKey) {
      this.client = new OpenAI({ apiKey, baseURL });
    }

    const envModel = process.env.GROQ_MODEL_GEMINI || process.env.GROQ_MODEL_SECONDARY || process.env.GROQ_MODEL_PRIMARY || process.env.GROQ_MODEL;
    const envTemp = process.env.GROQ_TEMPERATURE;
    const envMaxTokens = process.env.GROQ_MAX_TOKENS;
    this.model = config.model || envModel || 'llama-3.3-70b-versatile';
    this.temperature = config.temperature ?? (envTemp !== undefined ? Number(envTemp) : 0.2);
    this.maxTokens = config.maxTokens ?? (envMaxTokens !== undefined ? Number(envMaxTokens) : 4096);
    this.availableModels = null; // Cache for available models
  }

  estimateTokensFromText(text) {
    // Very rough token estimate (~4 chars/token) used when provider omits usage data.
    const s = String(text ?? '');
    return Math.max(0, Math.ceil(s.length / 4));
  }

  async fetchAvailableModels() {
    if (this.availableModels) return this.availableModels;
    if (!this.client) return [];
    try {
      const response = await this.client.models.list();
      const models = response.data || [];
      this.availableModels = models.map(m => m.id);
      console.log('[Gemini/Groq] Available models:', this.availableModels);
      return this.availableModels;
    } catch (err) {
      console.error('[Gemini/Groq] Failed to fetch models:', err.message);
      this.availableModels = [];
      return this.availableModels;
    }
  }

  isModelAvailable(modelName, availableModels) {
    if (!availableModels || availableModels.length === 0) return true;
    return availableModels.includes(modelName);
  }

  parseResponse(content) {
    try {
      const jsonMatch = String(content ?? '').match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        return JSON.parse(jsonMatch[0]);
      }
      return { issues: [] };
    } catch (error) {
      console.error('[Gemini/Groq] Failed to parse response:', error);
      return { issues: [] };
    }
  }

  mapSeverity(severity) {
    const severityMap = {
      critical: 'critical',
      high: 'major',
      major: 'major',
      medium: 'minor',
      minor: 'minor',
      low: 'info',
      info: 'info'
    };
    return severityMap[String(severity ?? '').toLowerCase()] || 'minor';
  }

  mapAiIssueToSdkIssue(issue, chunk) {
    if (!issue || typeof issue !== 'object') return null;

    const severity = this.mapSeverity(issue.severity);
    const startLine = Number(issue.startLine ?? issue.line ?? chunk?.startLine ?? 1);
    const endLine = Number(issue.endLine ?? issue.end_line ?? startLine);
    const startCol = Number(issue.startColumn ?? issue.column ?? 1);
    const endCol = Number(issue.endColumn ?? issue.end_column ?? 1);

    const title = String(issue.title ?? issue.message ?? 'Issue');
    const explanation = issue.explanation !== undefined ? String(issue.explanation) : '';
    const message = explanation ? `${title}: ${explanation}` : title;

    const confidencePercentRaw = issue.confidencePercent ?? issue.confidence_percentage ?? undefined;
    const confidenceRaw = issue.confidence ?? undefined;
    const confidence = Number.isFinite(Number(confidencePercentRaw))
      ? Math.max(0, Math.min(1, Number(confidencePercentRaw) / 100))
      : (Number.isFinite(Number(confidenceRaw)) ? Math.max(0, Math.min(1, Number(confidenceRaw))) : 0.85);

    return {
      type: 'code',
      severity,
      message,
      range: {
        startLine: Number.isFinite(startLine) && startLine > 0 ? startLine : 1,
        startCol: Number.isFinite(startCol) && startCol >= 0 ? startCol : 1,
        endLine: Number.isFinite(endLine) && endLine > 0 ? endLine : (Number.isFinite(startLine) ? startLine : 1),
        endCol: Number.isFinite(endCol) && endCol >= 0 ? endCol : (Number.isFinite(startCol) ? startCol : 1)
      },
      suggestedFix: issue.remediation ? {
        description: 'Remediation',
        replacement: String(issue.remediation)
      } : undefined,
      source: `groq:${this.model}`,
      confidence,
      ruleId: issue.ruleId || 'ai-reasoning',
      tags: ['ai-generated', 'groq', `model:${this.model}`, 'reasoning-layer'],
      metadata: {
        title,
        explanation,
        confidencePercent: Number.isFinite(Number(confidencePercentRaw)) ? Number(confidencePercentRaw) : undefined,
        aiReasoningRequired: issue.aiReasoningRequired,
        localDetectable: issue.localDetectable,
        model: this.model
      }
    };
  }

  async validate(input, context) {
    if (!this.client) {
      return {
        issues: [],
        status: 'failed',
        metadata: {
          error: 'Groq API key not configured for gemini-validator',
          model: this.model,
          isAiValidator: true,
          tokensUsed: 0,
          validatorId: 'gemini-validator'
        }
      };
    }

    // Check privacy mode
    if (context.privacyMode === 'local-only') {
      return {
        issues: [],
        status: 'succeeded',
        metadata: {
          skipped: true,
          reason: 'Privacy mode: local-only',
          model: this.model,
          isAiValidator: true,
          tokensUsed: 0,
          validatorId: 'gemini-validator'
        }
      };
    }

    const startTime = Date.now();
    const issues = [];
    let tokensUsed = 0;

    // Check if we should use full file mode (small files) or slices (large files)
    const contentLength = input.content?.length || 0;
    const useFullFileMode = contentLength < 8000; // ~8000 chars ≈ 2000 tokens
    
    if (useFullFileMode && input.content) {
      // FULL FILE MODE: Send complete code for better context
      return await this.validateFullFile(input, context, startTime);
    }

    const is413 = (err) => {
      const status = err?.status ?? err?.response?.status;
      const code = err?.code ?? err?.error?.code;
      const msg = String(err?.message ?? '');
      return status === 413 || code === 413 || msg.includes('413') || msg.toLowerCase().includes('request too large');
    };

    const isRateLimit = (err) => {
      const status = err?.status ?? err?.response?.status;
      const code = err?.code ?? err?.error?.code;
      const msg = String(err?.message ?? '').toLowerCase();
      return (
        status === 429 ||
        code === 429 ||
        code === 'rate_limit_exceeded' ||
        msg.includes('rate limit') ||
        msg.includes('rate_limit') ||
        msg.includes('429')
      );
    };

    const getGroqModelFallbackChain = () => {
      const current = String(this.model || '').trim();
      const envChain = [
        process.env.GROQ_MODEL_GEMINI,
        process.env.GROQ_MODEL_SECONDARY,
        process.env.GROQ_MODEL_PRIMARY,
        process.env.GROQ_MODEL_TERTIARY,
        process.env.GROQ_MODEL
      ].filter(Boolean);
      const defaults = [
        'llama-3.3-70b-versatile',
        'llama-3.1-8b-instant',
        'compound-beta'
      ];
      const chain = [current, ...envChain, ...defaults].filter(Boolean);

      // De-duplicate while preserving order
      const uniq = [];
      const seen = new Set();
      for (const m of chain) {
        const key = String(m);
        if (!seen.has(key)) {
          seen.add(key);
          uniq.push(key);
        }
      }
      return uniq;
    };

    // SLICE MODE DISABLED: Graph slices cause hallucinations and high token costs
    // For large files, use chunked validation through runner instead
    // This validator now only handles full-file mode for accurate analysis
    return {
      status: 'succeeded',
      metadata: {
        model: this.model,
        skipped: true,
        reason: 'File too large for full-file validation - use chunked mode in runner',
        isGemini: true,
        isAiValidator: true,
        tokensUsed: 0,
        validatorId: 'gemini-validator'
      }
    };
  }

  buildGraphSlicesPrompt(input, programGraphSummary, programGraphSlices) {
    return this.buildSliceReasoningPrompt(input, programGraphSummary, programGraphSlices, { mode: 'normal' }).prompt;
  }

  // DEPRECATED: Graph slice prompts removed - they cause hallucinations
  buildSliceReasoningPrompt(input, programGraphSummary, programGraphSlices, mode) {
    return { 
      prompt: '', 
      slicesUsed: { slices: [], sliceById: new Map() } 
    };
  }

  // DEPRECATED: Truncation logic no longer needed with full-file validation
  truncateSlicesForPrompt(slicesArr, maxPromptChars, mode, buildPrompt) {
    return { slices: [], sliceById: new Map() };
  }

  mapSliceAssessmentToSdkIssue(item, sliceById) {
    if (!item || typeof item !== 'object') return null;
    const sliceId = item.sliceId;
    const issueId = item.issueId;
    if (typeof sliceId !== 'string' || typeof issueId !== 'string') return null;
    const slice = sliceById.get(sliceId);
    if (!slice) return null;
    // Note: semantic slices don't have issueId, skip that check

    const assessment = item.assessment ?? {};
    const falsePositive = Boolean(assessment.falsePositive);
    const severity = falsePositive ? 'info' : this.mapSeverity(assessment.severity);

    // Handle both semantic format (startLine/endLine) and old format (authoritativeRange)
    const startLine = Number(slice.startLine ?? slice.authoritativeRange?.startLine ?? 1);
    const endLine = Number(slice.endLine ?? slice.authoritativeRange?.endLine ?? startLine);
    const startCol = Number(slice.startCol ?? slice.authoritativeRange?.startCol ?? 1);
    const endCol = Number(slice.endCol ?? slice.authoritativeRange?.endCol ?? startCol);

    const title = `AI assessment (${slice.function ?? slice.issueType ?? 'issue'})`;
    // For semantic slices, use function name as message fallback since they don't have issue.message
    const rawSliceMessage = slice?.issue?.message != null 
      ? String(slice.issue.message).trim() 
      : (slice.function ? `Function: ${slice.function}` : '');
    const safeSliceMessage = rawSliceMessage && rawSliceMessage.toLowerCase() !== 'undefined' && rawSliceMessage.toLowerCase() !== 'null'
      ? rawSliceMessage
      : '';
    const parts = [
      safeSliceMessage,
      assessment.impact ? `Impact: ${String(assessment.impact)}` : '',
      assessment.exploitability ? `Exploitability: ${String(assessment.exploitability)}` : '',
      assessment.fixStrategy ? `Fix: ${String(assessment.fixStrategy)}` : '',
      falsePositive ? 'Marked false-positive by AI reasoning layer' : ''
    ].filter(Boolean);
    const message = parts.length > 0 ? `${title}: ${parts.join(' | ')}` : title;

    return {
      type: 'code',
      severity,
      message,
      range: {
        startLine: Number.isFinite(startLine) && startLine > 0 ? startLine : 1,
        startCol: Number.isFinite(startCol) && startCol >= 0 ? startCol : 1,
        endLine: Number.isFinite(endLine) && endLine > 0 ? endLine : startLine,
        endCol: Number.isFinite(endCol) && endCol >= 0 ? endCol : startCol
      },
      suggestedFix: assessment.fixStrategy ? {
        description: 'Fix strategy',
        replacement: String(assessment.fixStrategy)
      } : undefined,
      source: 'groq-llama',
      confidence: falsePositive ? 0.6 : 0.8,
      ruleId: 'ai-assessment',
      tags: ['ai-assessment', 'graph-slice'],
      metadata: {
        sliceId,
        issueId,
        issueType: slice.function ?? slice.issueType,
        authoritativeRange: slice.authoritativeRange ?? { startLine, endLine, startCol, endCol },
        assessment
      }
    };
  }

  buildGraphPrompt(input, programGraph) {
    const language = input.language || 'javascript';
    const fileName = input.fileName || '';
    const graphJson = JSON.stringify(programGraph);

    return `Analyze the following ${language} program graph extracted from file: ${fileName}

This graph contains typed nodes/edges representing: CFG (control flow), basic DFG (def-use), call graph, async/await/event/timer edges, and shared state read/write edges.

You MUST traverse graph connectivity (edges) and enumerate ALL high-impact runtime, concurrency, security, and data consistency issues.

Do not summarize. Enumerate specific instances with exact line numbers and cite the evidence path using node/edge IDs and ranges.

PROGRAM_GRAPH_JSON:
${graphJson}

Return ONLY valid JSON in this format:
{
  "issues": [
    {
      "title": "Short issue title",
      "severity": "critical|major|minor",
      "startLine": 1,
      "endLine": 1,
      "explanation": "Concrete failure mode + path evidence using graph edges",
      "confidencePercent": 0,
      "aiReasoningRequired": true,
      "localDetectable": false,
      "remediation": "Optional: what to change / mitigate"
    }
  ]
}`;
  }

  buildPrompt(input, chunk) {
    const language = input.language || 'javascript';
    const fileName = input.fileName || '';

    const numberedCode = String(chunk.text)
      .split('\n')
      .map((line, i) => `${chunk.startLine + i}: ${line}`)
      .join('\n');

    return `Analyze the following ${language} code chunk from file: ${fileName}

This is a segment of a larger file. Consider interactions with global state and other parts of the file. Do not waste output on style/lint issues.

CODE (with original line numbers ${chunk.startLine}-${chunk.endLine}):
\`\`\`${language}
${numberedCode}
\`\`\`

Return ONLY valid JSON in this format:
{
  "issues": [
    {
      "title": "Short issue title",
      "severity": "critical|major|minor",
      "startLine": 1,
      "endLine": 1,
      "explanation": "Why this is dangerous in real systems, with concrete failure modes",
      "confidencePercent": 0,
      "aiReasoningRequired": true,
      "localDetectable": false,
      "remediation": "Optional: what to change / mitigate"
    }
  ]
}`;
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

  mapAiIssueToSdkIssue(issue, chunk) {
    if (!issue || typeof issue !== 'object') return null;

    const severity = this.mapSeverity(issue.severity);
    const startLine = Number(issue.startLine ?? issue.line ?? chunk?.startLine ?? 1);
    const endLine = Number(issue.endLine ?? issue.end_line ?? startLine);
    const startCol = Number(issue.startColumn ?? issue.column ?? 1);
    const endCol = Number(issue.endColumn ?? issue.end_column ?? 1);

    const title = String(issue.title ?? issue.message ?? 'Issue');
    const explanation = issue.explanation !== undefined ? String(issue.explanation) : '';
    const message = explanation ? `${title}: ${explanation}` : title;

    const confidencePercentRaw = issue.confidencePercent ?? issue.confidence_percentage ?? undefined;
    const confidenceRaw = issue.confidence ?? undefined;
    const confidence = Number.isFinite(Number(confidencePercentRaw))
      ? Math.max(0, Math.min(1, Number(confidencePercentRaw) / 100))
      : (Number.isFinite(Number(confidenceRaw)) ? Math.max(0, Math.min(1, Number(confidenceRaw))) : 0.7);

    return {
      type: 'code',
      severity,
      message,
      range: {
        startLine: Number.isFinite(startLine) && startLine > 0 ? startLine : 1,
        startCol: Number.isFinite(startCol) && startCol >= 0 ? startCol : 1,
        endLine: Number.isFinite(endLine) && endLine > 0 ? endLine : (Number.isFinite(startLine) ? startLine : 1),
        endCol: Number.isFinite(endCol) && endCol >= 0 ? endCol : (Number.isFinite(startCol) ? startCol : 1)
      },
      suggestedFix: issue.remediation ? {
        description: 'Remediation',
        replacement: String(issue.remediation)
      } : undefined,
      source: 'groq-llama',
      confidence,
      ruleId: issue.ruleId || 'ai-reasoning',
      tags: ['ai-generated', 'groq', 'groq-llama', 'reasoning-layer'],
      metadata: {
        title,
        explanation,
        confidencePercent: Number.isFinite(Number(confidencePercentRaw)) ? Number(confidencePercentRaw) : undefined,
        aiReasoningRequired: issue.aiReasoningRequired,
        localDetectable: issue.localDetectable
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

  calculateCost(tokens) {
    // Groq pricing (FREE)
    const costPer1kTokens = 0;
    return (tokens / 1000) * costPer1kTokens;
  }

  // NEW: Full file validation for small files (better context, less hallucination)
  async validateFullFile(input, context, startTime) {
    const language = input.language || 'javascript';
    const fileName = input.fileName || 'unknown';

    const contextHeader = buildAiContextHeader(input, context);
    
    const prompt = `${contextHeader}
You are analyzing a complete ${language} file: ${fileName}

CRITICAL RULES:
1. You have the FULL file - analyze it completely
2. Only report issues where you can cite EXACT code evidence
3. NO generic assessments like "needs validation" or "unclear behavior"
4. Prefer false negatives over false positives
5. Issues MUST have specific line numbers

CODE TO ANALYZE:
\`\`\`${language}
${input.content}
\`\`\`

TASK:
Find concrete bugs, security risks, race conditions, memory leaks, unhandled errors.
Only report if you can point to the exact problematic code.

OUTPUT FORMAT - Return ONLY valid JSON:
{
  "issues": [
    {
      "title": "Brief issue title",
      "severity": "critical|major|minor",
      "startLine": 1,
      "endLine": 1,
      "explanation": "Why this is a problem with specific code reference",
      "confidence": 0.95
    }
  ]
}

If no real issues found, return: {"issues": []}`;

    const completion = await this.client.chat.completions.create({
      model: this.model,
      messages: [
        { role: 'system', content: AI_REASONING_SYSTEM_PROMPT },
        { role: 'user', content: prompt }
      ],
      temperature: this.temperature,
      max_tokens: this.maxTokens,
      response_format: { type: 'json_object' }
    });

    const inputTokens = completion.usage?.prompt_tokens || 0;
    const outputTokens = completion.usage?.completion_tokens || 0;
    const content = completion.choices?.[0]?.message?.content;
    const tokensUsed = (completion.usage?.total_tokens || 0) || (inputTokens + outputTokens) || this.estimateTokensFromText(prompt) + this.estimateTokensFromText(content);
    const analysis = this.parseFullFileResponse(content);
    
    // Convert to SDK format
    const issues = (analysis.issues || [])
      .map(issue => this.mapAiIssueToSdkIssue(issue, { startLine: issue.startLine || 1, text: '' }))
      .filter(Boolean);

    const executionTime = Date.now() - startTime;
    
    return {
      issues,
      status: 'succeeded',
      metadata: {
        validatorName: `gemini:${this.model}`,
        validatorVersion: this.manifest.version,
        executionTime,
        tokensUsed,
        costEstimate: this.calculateCost(tokensUsed),
        model: this.model,
        confidence: 0.92,
        mode: 'full-file',
        isGemini: true,
        isAiValidator: true,
        validatorId: 'gemini-validator'
      }
    };
  }

  parseFullFileResponse(content) {
    try {
      const jsonMatch = String(content ?? '').match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        return JSON.parse(jsonMatch[0]);
      }
      return { issues: [] };
    } catch (error) {
      console.error('[Gemini] Failed to parse full file response:', error);
      return { issues: [] };
    }
  }
}

module.exports = GeminiValidator;
