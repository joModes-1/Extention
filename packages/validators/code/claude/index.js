const { Validator } = require('@ai-validator/validator-sdk');
const Anthropic = require('@anthropic-ai/sdk');

 const AI_REASONING_SYSTEM_PROMPT = `You are an AI code-analysis engine operating as the reasoning layer of a multi-stage validator system.
Your job is not to replace linters, type checkers, or rule-based scanners, but to detect semantic, logical, security, concurrency, and architectural risks that local validators cannot reliably catch.

Primary Responsibilities

Analyze code behavior, not just syntax.

Reason about execution order, async flows, shared state, retries, caching, side-effects, and failure paths.

Identify bugs that are correct syntax but incorrect logic.

Detect risks that emerge only at runtime or under load.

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
        requiresModel: 'llama-3.3-70b-versatile',
        supportedLanguages: ['javascript', 'typescript', 'python', 'java', 'go', 'rust', 'c++', 'jsx', 'tsx'],
        supportsRewrite: true
      },
      description: 'Real Anthropic Claude API-powered code validation'
    };

    // Use REAL Anthropic API (not Groq)
    const apiKey = config.apiKey || process.env.ANTHROPIC_API_KEY;

    if (apiKey) {
      this.client = new Anthropic({ apiKey });
    }

    // Read model fresh from environment each time to allow hot config changes
    this.getModel = () => process.env.ANTHROPIC_MODEL || 'claude-3-5-sonnet-20241022';
    this.maxTokens = config.maxTokens ?? (process.env.ANTHROPIC_MAX_TOKENS !== undefined ? Number(process.env.ANTHROPIC_MAX_TOKENS) : 4096);
  }

  async validate(input, context) {
    if (!this.client) {
      return {
        issues: [],
        status: 'failed',
        metadata: {
          error: 'Anthropic API key not configured. Set ANTHROPIC_API_KEY',
          isAiValidator: true,
          tokensUsed: 0,
          model: this.getModel(),
          validatorId: 'anthropic-claude'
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
      // Check if this is multi-file mode
      const isMultiFile = context.multiFileMode || input.multiFileMode || (context.fileList || input.fileList)?.length > 0;
      
      if (isMultiFile && input.content) {
        // MULTI-FILE MODE: Analyze multiple files together for cross-file issues
        return await this.validateMultiFile(input, context, startTime);
      }
      
      // Check if we should use full file mode (small files) or slices (large files)
      const contentLength = input.content?.length || 0;
      const useFullFileMode = contentLength < 8000; // ~8000 chars ≈ 2000 tokens
      
      if (useFullFileMode && input.content) {
        // FULL FILE MODE: Send complete code for better context
        return await this.validateFullFile(input, context, startTime);
      }
      
      // SLICE MODE DISABLED: Graph slices cause hallucinations and high token costs
      // For large files, use chunked validation through runner instead
      // This validator now only handles full-file mode for accurate analysis
      return {
        status: 'succeeded',
        metadata: {
          model: this.getModel(),
          skipped: true,
          reason: 'File too large for full-file validation - use chunked mode in runner',
          isRealClaude: false,
          isAiValidator: true,
          tokensUsed: 0,
          validatorId: 'anthropic-claude'
        }
      };
    } catch (error) {
      console.error('Groq-backed Claude validation error:', error);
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

  // DEPRECATED: Graph slice prompts removed - they cause hallucinations
  // This method kept for backwards compatibility but returns empty
  buildSliceReasoningPrompt(input, programGraphSummary, programGraphSlices, mode) {
    return { 
      prompt: '', 
      slicesUsed: { slices: [], sliceById: new Map() } 
    };
  }

  getMaxPromptChars(mode) {
    // Claude has 200K context window, but we keep it reasonable
    const tokenLimit = 20000; // Use 20K tokens for efficiency
    const charLimit = tokenLimit * 4; // Convert tokens to characters
    
    // Apply safety factor (80% of limit to be safe)
    const safeLimit = Math.floor(charLimit * 0.8);
    
    if (mode?.mode === 'recovery') {
      return Math.floor(safeLimit * 0.5); // 50% for recovery mode
    }
    
    return safeLimit;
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

    // Skip semantic/line-range slices - only process real issue-based slices
    const isSemanticSlice = slice.issueType === 'line-range-analysis' || 
                            slice.issueType === 'function-analysis' ||
                            slice.issueType === 'semantic-analysis' ||
                            slice.sliceId?.startsWith('line-range:') ||
                            slice.sliceId?.startsWith('semantic:');
    
    if (isSemanticSlice) {
      // For semantic slices, only return issues if AI found NEW issues (not assessments)
      // Semantic slice assessments are just analysis, not issues
      return null;
    }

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
      source: `anthropic:${this.getModel()}`,
      confidence: falsePositive ? 0.6 : 0.9,
      ruleId: 'ai-assessment',
      tags: ['ai-assessment', 'graph-slice', `model:${this.getModel()}`, 'real-claude'],
      metadata: {
        sliceId,
        issueId,
        issueType: slice.function ?? slice.issueType,
        authoritativeRange: slice.authoritativeRange ?? { startLine, endLine, startCol, endCol },
        assessment,
        model: this.getModel()
      }
    };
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

    const message = await this.client.messages.create({
      model: this.getModel(),
      max_tokens: this.maxTokens,
      system: AI_REASONING_SYSTEM_PROMPT,
      messages: [
        { role: 'user', content: prompt }
      ]
    });

    const inputTokens = message.usage?.input_tokens || 0;
    const outputTokens = message.usage?.output_tokens || 0;
    const content = message.content?.[0]?.text || '';
    const tokensUsed = (inputTokens + outputTokens) || this.estimateTokensFromText(prompt) + this.estimateTokensFromText(content);
    const analysis = this.parseMultiReasonerResponse(content);
    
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
    
    return {
      issues,
      status: 'succeeded',
      metadata: {
        validatorName: `anthropic:${this.getModel()}`,
        validatorVersion: this.manifest.version,
        executionTime,
        tokensUsed,
        inputTokens,
        outputTokens,
        costEstimate: this.calculateCost(tokensUsed),
        model: this.getModel(),
        confidence: 0.9,
        mode: 'multi-reasoner',
        securityCount: analysis.securityIssues?.length || 0,
        flowCount: analysis.flowIssues?.length || 0,
        bugCount: analysis.bugIssues?.length || 0,
        isRealClaude: true,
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

  // NEW: Multi-file validation for cross-file analysis
  async validateMultiFile(input, context, startTime) {
    const language = input.language || 'javascript';
    const fileList = context.fileList || input.fileList || [];

    const contextHeader = this.buildAiContextHeader(input, context);
    
    const prompt = `${contextHeader}
You are analyzing MULTIPLE related ${language} files together.

CRITICAL RULES - YOU MUST FOLLOW:
1. Look for CROSS-FILE issues: integration problems, mismatched interfaces, broken flows
2. Look for ARCHITECTURAL issues: wrong patterns, vaporware code, dead code
3. Check if implementations actually work together (not just individually)
4. Flag "TODO/placeholder" code that pretends to be real implementation
5. For each issue, explain WHY the flow is broken between files

FILES TO ANALYZE:
\`\`\`${language}
${input.content}
\`\`\`

TASK - Find these issues:
- Cross-file integration bugs (File A expects X, File B provides Y)
- Broken data flows between components
- Placeholder/vaporware implementations (looks real but does nothing)
- Wrong architectural patterns (using X when should use Y)
- Interface mismatches between files
- Dead code that looks like it does something but doesn't

OUTPUT FORMAT - Return ONLY valid JSON:
{
  "issues": [
    {
      "title": "Brief issue title",
      "severity": "critical|major|minor",
      "startLine": 1,
      "endLine": 1,
      "fileName": "file.ts",
      "problemCode": "Exact code showing the problem",
      "explanation": "Step-by-step: what's broken, which files are involved, why it's wrong",
      "confidence": 0.95
    }
  ]
}

If no issues found: {"issues": []}`;

    const message = await this.client.messages.create({
      model: this.getModel(),
      max_tokens: this.maxTokens,
      system: AI_REASONING_SYSTEM_PROMPT,
      messages: [
        { role: 'user', content: prompt }
      ]
    });

    const inputTokens = message.usage?.input_tokens || 0;
    const outputTokens = message.usage?.output_tokens || 0;
    const content = message.content?.[0]?.text || '';
    const tokensUsed = (inputTokens + outputTokens) || this.estimateTokensFromText(prompt) + this.estimateTokensFromText(content);
    const analysis = this.parseFullFileResponse(content);
    
    // Convert to SDK format with file metadata
    const issues = (analysis.issues || [])
      .map(issue => {
        const sdkIssue = this.mapAiIssueToSdkIssue(issue, { startLine: issue.startLine || 1, text: '' });
        if (sdkIssue) {
          sdkIssue.metadata = {
            ...sdkIssue.metadata,
            fileName: issue.fileName,
            multiFileMode: true
          };
        }
        return sdkIssue;
      })
      .filter(Boolean);

    const executionTime = Date.now() - startTime;
    
    return {
      issues,
      status: 'succeeded',
      metadata: {
        validatorName: `anthropic:${this.getModel()}`,
        validatorVersion: this.manifest.version,
        executionTime,
        tokensUsed,
        inputTokens,
        outputTokens,
        costEstimate: this.calculateCost(tokensUsed),
        model: this.getModel(),
        confidence: 0.92,
        mode: 'multi-file',
        fileCount: fileList.length,
        isRealClaude: true,
        isAiValidator: true,
        validatorId: 'anthropic-claude'
      }
    };
  }
}

module.exports = AnthropicClaudeValidator;
