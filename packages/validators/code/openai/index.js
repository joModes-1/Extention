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

 function dedupeIssuesByFingerprint(issues) {
   const seen = new Set();
   const out = [];
   for (const i of issues || []) {
     const msg = String(i?.message ?? '');
     const sl = Number(i?.range?.startLine ?? 0);
     const ruleId = String(i?.ruleId ?? '');
     const source = String(i?.source ?? '');
     const key = `${sl}:${ruleId}:${source}:${msg.slice(0, 120)}`;
     if (seen.has(key)) continue;
     seen.add(key);
     out.push(i);
   }
   return out;
 }

class OpenAIGPTValidator extends Validator {
  constructor(config = {}) {
    super();
    this.manifest = {
      name: 'openai-gpt',
      version: '1.0.0',
      type: 'code',
      source: 'openai-gpt',
      capabilities: {
        supportsIncremental: true,
        supportsFixes: true,
        requiresNetwork: true,
        requiresModel: 'gpt-4',
        supportedLanguages: ['javascript', 'typescript', 'python', 'java', 'go', 'rust', 'c++', 'jsx', 'tsx']
      },
      description: 'OpenAI GPT-4 AI-powered code validation with advanced reasoning'
    };

    // Initialize OpenAI client with REAL OpenAI API (not Groq)
    if (config.apiKey || process.env.OPENAI_API_KEY) {
      const clientConfig = {
        apiKey: config.apiKey || process.env.OPENAI_API_KEY
      };
      // Only use custom baseURL if explicitly configured for OpenAI-compatible APIs
      // By default, use real OpenAI API (api.openai.com)
      const baseURL = config.baseURL || config.apiUrl;
      if (baseURL) {
        clientConfig.baseURL = baseURL;
      }
      this.client = new OpenAI(clientConfig);
    }

    const envModel = process.env.OPENAI_MODEL;
    const envTemp = process.env.OPENAI_TEMPERATURE;
    const envMaxTokens = process.env.OPENAI_MAX_TOKENS;
    this.model = config.model || envModel || 'gpt-4';
    this.temperature = config.temperature ?? (envTemp !== undefined ? Number(envTemp) : 0.2);
    this.maxTokens = config.maxTokens ?? (envMaxTokens !== undefined ? Number(envMaxTokens) : 4096);
  }

  async validate(input, context) {
    if (!this.client) {
      return { issues: [], metadata: { error: 'OpenAI API key not configured' } };
    }

    // Check privacy mode
    if (context.privacyMode === 'local-only') {
      return { issues: [], metadata: { skipped: true, reason: 'Privacy mode: local-only' } };
    }

    const startTime = Date.now();
    const issues = [];
    let tokensUsed = 0;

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

    const getOpenAIModelFallbackChain = () => {
      const current = String(this.model || '').trim();
      const envChain = [
        process.env.OPENAI_MODEL_GPT4,
        process.env.OPENAI_MODEL_GPT4_TURBO,
        process.env.OPENAI_MODEL_GPT35,
        process.env.OPENAI_MODEL_PRIMARY,
        process.env.OPENAI_MODEL_SECONDARY
      ].filter(Boolean);
      const defaults = [
        'gpt-4',
        'gpt-4-turbo',
        'gpt-3.5-turbo'
      ];
      const chain = [current, ...envChain, ...defaults].filter(Boolean);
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

    const delay = async (ms) => {
      if (!ms || ms <= 0) return;
      await new Promise(resolve => setTimeout(resolve, ms));
    };

    try {
      if (context && (context.programGraphSlices || context.programGraph)) {
        const useSlices = Array.isArray(context.programGraphSlices);
        const endLineFallback = Number(context.programGraphSummary?.lineCount ?? context.programGraph?.lineCount ?? 1);

        const contextHeader = buildAiContextHeader(input, context);

        // Graph-first pass: produce *additional* issues from graph connectivity & summary.
        // This intentionally does NOT replace the slice-based pass; it complements it.
        const runGraphOnce = async () => {
          if (!context.programGraph) return [];
          const graphPrompt = `${contextHeader}\n${this.buildGraphPrompt(input, context.programGraph)}\n\nOUTPUT: Return ONLY valid JSON: {"issues": []}`;
          const completion = await this.client.chat.completions.create({
            model: this.model,
            messages: [
              { role: 'system', content: AI_REASONING_SYSTEM_PROMPT },
              { role: 'user', content: graphPrompt }
            ],
            temperature: this.temperature,
            max_tokens: Math.min(this.maxTokens, 2000),
            response_format: { type: 'json_object' }
          });

          tokensUsed += completion.usage?.total_tokens || 0;
          const response = this.parseResponse(completion.choices?.[0]?.message?.content);
          const graphIssues = Array.isArray(response.issues) ? response.issues : [];
          const mapped = [];
          for (const gi of graphIssues) {
            const m = this.mapAiIssueToSdkIssue(gi, { startLine: 1, endLine: endLineFallback, text: '' });
            if (m) mapped.push(m);
          }
          return mapped;
        };

        const runOnce = async (mode) => {
          // Always use slices - never fall back to full graph
          if (!useSlices) {
            throw new Error('programGraphSlices must be an array');
          }
          const promptData = this.buildSliceReasoningPrompt(input, context.programGraphSummary, context.programGraphSlices, mode);
          const promptWithHeader = `${contextHeader}\n${promptData.prompt}`;

          const chain = getOpenAIModelFallbackChain();
          const maxAttempts = Math.min(chain.length, 6);
          let lastError;
          let completion = null;

          for (let i = 0; i < maxAttempts; i++) {
            const tryModel = chain[i];
            if (tryModel && tryModel !== this.model) {
              this.model = tryModel;
            }

            try {
              completion = await this.client.chat.completions.create({
                model: this.model,
                messages: [
                  { role: 'system', content: AI_REASONING_SYSTEM_PROMPT },
                  { role: 'user', content: promptWithHeader }
                ],
                temperature: this.temperature,
                max_tokens: this.maxTokens,
                response_format: { type: 'json_object' }
              });
              lastError = undefined;
              break;
            } catch (err) {
              lastError = err;
              const code = err?.code ?? err?.error?.code;

              // On rate limit, try next model after short delay
              if (isRateLimit(err)) {
                const retryAfter = err?.headers?.['retry-after'] ?? err?.response?.headers?.['retry-after'] ?? 1;
                await delay(Number(retryAfter) * 1000);
                continue;
              }

              // On model decommissioned, try next model immediately
              if (code === 'model_decommissioned') {
                continue;
              }

              // On 413, don't retry - let caller handle with recovery mode
              if (is413(err)) {
                throw err;
              }

              // Other errors: throw immediately
              throw err;
            }
          }

          if (!completion) {
            throw lastError ?? new Error('OpenAI completion failed after trying all models');
          }

          tokensUsed += completion.usage?.total_tokens || 0;
          const response = this.parseResponse(completion.choices?.[0]?.message?.content);

          const assessments = Array.isArray(response.assessments) ? response.assessments : [];
          const newIssues = Array.isArray(response.newIssues) ? response.newIssues : [];
          const sliceById = promptData.slicesUsed?.sliceById ?? new Map();
          
          // Process slice assessments
          for (const item of assessments) {
            const mapped = this.mapSliceAssessmentToSdkIssue(item, sliceById);
            if (mapped) issues.push(mapped);
          }
          
          // Process newly discovered issues from graph analysis
          for (const issue of newIssues) {
            const mapped = this.mapAiIssueToSdkIssue(issue, { startLine: 1, endLine: endLineFallback, text: '' });
            if (mapped) issues.push(mapped);
          }
        };

        // Run the graph-first pass once before slice assessment.
        // If it fails, do not fail the whole validator; keep slice pass results.
        try {
          const graphPassIssues = await runGraphOnce();
          for (const gi of graphPassIssues) issues.push(gi);
        } catch (e) {
          // Non-fatal: graph can be large or unsupported; slice pass still provides value.
        }

        try {
          await runOnce({ mode: 'normal' });
        } catch (err) {
          if (useSlices && is413(err)) {
            try {
              await runOnce({ mode: 'recovery' });
            } catch (err2) {
              console.error('OpenAI validation error (413 retry failed):', err2);
              return {
                issues: [],
                status: 'succeeded',
                metadata: {
                  skipped: true,
                  reason: 'AI enrichment skipped after 413 retry failure',
                  error: String(err2?.message ?? err2),
                  executionTime: Date.now() - startTime,
                  tokensUsed,
                  model: this.model
                }
              };
            }
          } else {
            throw err;
          }
        }

        const finalIssues = dedupeIssuesByFingerprint(issues);
        return {
          issues: finalIssues,
          status: 'succeeded',
          metadata: {
            validatorName: `openai:${this.model}`,
            validatorVersion: this.manifest.version,
            executionTime: Date.now() - startTime,
            tokensUsed,
            model: this.model
          }
        };
      }
    } catch (error) {
      console.error('OpenAI validation error:', error);
      return {
        issues: [],
        status: 'failed',
        metadata: {
          error: error.message,
          validatorVersion: this.manifest.version,
          executionTime: Date.now() - startTime,
          model: this.model
        }
      };
    }

    return {
      issues: [],
      status: 'succeeded',
      metadata: {
        validatorVersion: this.manifest.version,
        executionTime: Date.now() - startTime,
        source: 'openai-gpt',
        skipped: true,
        reason: 'programGraph missing (chunk fallback disabled)'
      }
    };
  }

  buildGraphSlicesPrompt(input, programGraphSummary, programGraphSlices) {
    return this.buildSliceReasoningPrompt(input, programGraphSummary, programGraphSlices, { mode: 'normal' }).prompt;
  }

  buildSliceReasoningPrompt(input, programGraphSummary, programGraphSlices, mode) {
    const language = input.language || 'javascript';
    const fileName = input.fileName || '';
    const maxPromptChars = this.getMaxPromptChars(mode);

    const summaryObj = programGraphSummary ?? {};
    const slicesArr = Array.isArray(programGraphSlices) ? programGraphSlices : [];

    // Check if using new semantic format
    const isSemanticFormat = slicesArr.length > 0 && slicesArr[0]?.codeSnippet !== undefined;

    if (isSemanticFormat) {
      // New semantic compressed format - human readable
      const maxSlices = mode?.mode === 'recovery' ? 5 : 10;
      const keptSlices = slicesArr.slice(0, maxSlices);
      
      const slicesContent = keptSlices.map((s, i) => `
=== SLICE ${i + 1}: ${s.function} ===
Function: ${s.function}
Signature: ${s.signature}
Location: Lines ${s.lines} (${s.lineCount} lines)
Complexity: ${s.complexity}
Async: ${s.isAsync ? 'Yes' : 'No'}
Exported: ${s.exported ? 'Yes' : 'No'}

Code:
\`\`\`${language}
${s.codeSnippet}
\`\`\`

Semantic Summary:
- Calls: ${s.semantics.calls.join(', ') || 'None'}
- Call Count: ${s.semantics.callCount}
- Has Async: ${s.semantics.hasAsync}
- Has Error Handling: ${s.semantics.hasErrorHandling}
- Has Loops: ${s.semantics.hasLoops}
- Has Conditionals: ${s.semantics.hasConditionals}
- State Mutations: ${s.semantics.mutations.join(', ') || 'None'}
`).join('\n');

      const summaryJson = JSON.stringify(summaryObj, null, 2);
      
      const prompt = `You are given code function slices extracted from file: ${fileName} (${language}).

TASK:
1. FIRST, assess each provided function slice for security risks, concurrency issues, async bugs, and architectural problems.
2. THEN, analyze the code to discover ADDITIONAL high-impact issues not immediately visible.

CRITICAL RULES:
- You MUST assess ALL provided slices (one assessment per slice).
- Only report issues where you can point to specific problematic code.
- Focus on: security risks, race conditions, memory leaks, async bugs, unhandled errors.
- Prefer false negatives over false positives - if unsure, skip it.

INPUT:
FILE SUMMARY:
${summaryJson}

FUNCTION SLICES:
${slicesContent}

OUTPUT:
Return ONLY valid JSON in this exact schema:
{
  "assessments": [
    {
      "sliceId": "slice_N",
      "issueId": "function-analysis:FUNCTION_NAME",
      "assessment": {
        "severity": "critical|major|minor",
        "impact": "...",
        "exploitability": "...",
        "fixStrategy": "...",
        "falsePositive": false
      }
    }
  ],
  "newIssues": [
    {
      "title": "Issue title",
      "severity": "critical|major|minor",
      "startLine": 1,
      "endLine": 1,
      "explanation": "Why this is a problem with specific code reference",
      "fixStrategy": "How to fix"
    }
  ]
}

The assessments array MUST contain one entry per provided slice. The newIssues array SHOULD contain additional issues discovered from analysis.`;

      const sliceById = new Map(keptSlices.map((s, i) => [`slice_${i}`, s]));
      return { prompt, slicesUsed: { slices: keptSlices, sliceById } };
    }

    // Old format fallback
    const buildPrompt = (slices) => {
      const summaryJson = JSON.stringify(summaryObj);
      const slicesJson = JSON.stringify(slices);
      return `You are given program-graph slices extracted from file: ${fileName} (${language}).

TASK:
1. FIRST, assess each provided slice (severity, impact, exploitability, fix strategy).
2. THEN, analyze the graph structure to discover ADDITIONAL high-impact issues not covered by slices.

CRITICAL RULES:
- You MUST assess ALL provided slices (one assessment per slice).
- You MAY discover new issues by analyzing graph connectivity (CFG, DFG, call edges).
- For new issues, use the exact line numbers from the graph nodes.
- Focus on: security risks, race conditions, memory leaks, crypto weaknesses, async bugs.

INPUT:
PROGRAM_GRAPH_SUMMARY_JSON:
${summaryJson}

PROGRAM_GRAPH_SLICES_JSON:
${slicesJson}

OUTPUT:
Return ONLY valid JSON in this exact schema:
{
  "assessments": [
    {
      "sliceId": "...",
      "issueId": "...",
      "assessment": {
        "severity": "critical|major|minor",
        "impact": "...",
        "exploitability": "...",
        "fixStrategy": "...",
        "falsePositive": false
      }
    }
  ],
  "newIssues": [
    {
      "title": "Issue title",
      "severity": "critical|major|minor",
      "startLine": 1,
      "endLine": 1,
      "explanation": "Why this is a problem",
      "fixStrategy": "How to fix"
    }
  ]
}

The assessments array MUST contain one entry per provided slice. The newIssues array SHOULD contain additional issues discovered from graph analysis.`;
    };

    const truncated = this.truncateSlicesForPrompt(slicesArr, maxPromptChars, mode, buildPrompt);
    const prompt = buildPrompt(truncated.slices);

    return {
      prompt,
      slicesUsed: {
        slices: truncated.slices,
        sliceById: truncated.sliceById
      }
    };
  }

  getMaxPromptChars(mode) {
    // Token limits by model (rough: 1 token ≈ 4 characters)
    const modelTokenLimits = {
      'gpt-4': 6000,           // 8K token limit
      'gpt-4-turbo': 10000,    // 128K context
      'gpt-3.5-turbo': 3000    // 4K token limit
    };
    
    const tokenLimit = modelTokenLimits[this.model] || 5000;
    const charLimit = tokenLimit * 4; // Convert tokens to characters
    
    // Apply safety factor (80% of limit to be safe)
    const safeLimit = Math.floor(charLimit * 0.8);
    
    if (mode?.mode === 'recovery') {
      return Math.floor(safeLimit * 0.5); // 50% for recovery mode
    }
    
    return safeLimit;
  }

  truncateSlicesForPrompt(slicesArr, maxPromptChars, mode, buildPrompt) {
    const edgeKindPriority = ['cfg', 'dfg', 'defines', 'uses', 'call', 'await', 'event', 'state_write', 'state_read', 'contains'];
    // Use much smaller slice limits - max 3 slices to fit within token budget
    const maxSlices = mode?.mode === 'recovery' ? 2 : 3;

    const baseSlices = slicesArr.slice(0, maxSlices);

    const truncateText = (s, n) => {
      const str = String(s ?? '');
      const cap = Number(n);
      if (!Number.isFinite(cap) || cap < 0) return str;
      if (str.length <= cap) return str;
      return str.slice(0, cap);
    };

    const build = (allowedKinds, edgeCap, compactMode) => {
      const sliceById = new Map();
      const outSlices = baseSlices.map(s => {
        let keptEdges = Array.isArray(s?.graph?.edges) ? s.graph.edges.filter(e => allowedKinds.has(e.kind)) : [];
        const cfgEdges = keptEdges
          .filter(e => e?.kind === 'cfg')
          .slice()
          .sort((a, b) => String(a?.id).localeCompare(String(b?.id)));
        const nonCfgEdges = keptEdges
          .filter(e => e?.kind !== 'cfg')
          .slice()
          .sort((a, b) => String(a?.id).localeCompare(String(b?.id)));
        keptEdges = cfgEdges.concat(nonCfgEdges);
        if (Number.isFinite(Number(edgeCap)) && Number(edgeCap) > 0) {
          keptEdges = keptEdges.slice(0, Number(edgeCap));
        }
        const nodesById = new Map((Array.isArray(s?.graph?.nodes) ? s.graph.nodes : []).map(n => [n.id, n]));

        const neededNodeIds = new Set();
        for (const e of keptEdges) {
          if (typeof e.from === 'string') neededNodeIds.add(e.from);
          if (typeof e.to === 'string' && nodesById.has(e.to)) neededNodeIds.add(e.to);
        }
        if (s?.context?.enclosingFunction?.id) neededNodeIds.add(s.context.enclosingFunction.id);

        const keptNodes = Array.from(neededNodeIds)
          .sort()
          .map(id => nodesById.get(id))
          .filter(Boolean);

        const issueObj = s?.issue && typeof s.issue === 'object' ? s.issue : null;
        const issueMessageCap = compactMode === 0 ? 200 : (compactMode === 1 ? 80 : 0);
        const compactIssue = issueObj ? {
          id: issueObj.id,
          source: issueObj.source,
          ruleId: issueObj.ruleId,
          severity: issueObj.severity,
          message: issueMessageCap > 0 ? truncateText(issueObj.message, issueMessageCap) : undefined
        } : null;

        const includeNodeRanges = compactMode <= 1;
        const compactNodes = keptNodes.map(n => {
          if (!n || typeof n !== 'object') return n;
          if (!includeNodeRanges) {
            return { id: n.id, kind: n.kind };
          }
          return n;
        });

        const compact = {
          sliceId: s.sliceId,
          issueId: s.issueId,
          issueType: s.issueType,
          authoritativeRange: s.authoritativeRange,
          issue: compactIssue,
          context: {
            enclosingFunction: s?.context?.enclosingFunction ?? null
          },
          graph: {
            nodes: compactNodes,
            edges: keptEdges
          }
        };
        if (typeof compact.sliceId === 'string') sliceById.set(compact.sliceId, compact);
        return compact;
      });

      const size = buildPrompt(outSlices).length;
      return { outSlices, sliceById, size };
    };

    let allowedKinds = new Set(edgeKindPriority);
    let edgeCap = undefined;
    let compactMode = 0;
    let built = build(allowedKinds, edgeCap, compactMode);

    // Deterministic truncation priority: always keep CFG edges.
    for (let i = edgeKindPriority.length - 1; i >= 1 && built.size > maxPromptChars; i--) {
      allowedKinds = new Set(edgeKindPriority.slice(0, i));
      built = build(allowedKinds, edgeCap, compactMode);
    }

    while (built.size > maxPromptChars && built.outSlices.length > 1) {
      const next = built.outSlices.slice(0, Math.max(1, Math.floor(built.outSlices.length * 0.7)));
      const sliceById = new Map(next.map(s => [s.sliceId, s]));
      built = { outSlices: next, sliceById, size: buildPrompt(next).length };
    }

    // Last-resort deterministic shrink: cap the number of edges per slice.
    // This preserves slice headers + enclosing function and never truncates JSON mid-object.
    if (built.size > maxPromptChars) {
      const initialCap = mode?.mode === 'recovery' ? 10 : 20; // Much smaller caps
      edgeCap = initialCap;
      while (edgeCap >= 1) {
        const attempt = build(allowedKinds, edgeCap, compactMode);
        built = attempt;
        if (built.size <= maxPromptChars) break;
        edgeCap = Math.max(1, Math.floor(edgeCap * 0.5)); // More aggressive reduction
        if (edgeCap === 1) {
          // One final attempt at the minimal cap.
          const last = build(allowedKinds, 1, compactMode);
          built = last;
          break;
        }
      }
    }

    // If we're still over budget, deterministically compact slice JSON fields (issue message, then node ranges).
    while (built.size > maxPromptChars && compactMode < 2) {
      compactMode += 1;
      built = build(allowedKinds, edgeCap, compactMode);
    }

    return { slices: built.outSlices, sliceById: built.sliceById };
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

    return this.createIssue({
      message,
      severity,
      confidence: falsePositive ? 0.6 : 0.8,
      range: {
        startLine: Number.isFinite(startLine) && startLine > 0 ? startLine : 1,
        startCol: Number.isFinite(startCol) && startCol >= 0 ? startCol : 1,
        endLine: Number.isFinite(endLine) && endLine > 0 ? endLine : startLine,
        endCol: Number.isFinite(endCol) && endCol >= 0 ? endCol : startCol
      },
      ruleId: 'ai-assessment',
      tags: ['ai-assessment', 'graph-slice'],
      metadata: {
        sliceId,
        issueId,
        issueType: slice.function ?? slice.issueType,
        authoritativeRange: slice.authoritativeRange ?? { startLine, endLine, startCol, endCol },
        assessment
      }
    });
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

This is a segment of a larger file. Consider interactions with global state and other parts of the file. Focus on high-impact semantic/runtime/architecture risks.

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
      const jsonMatch = String(content ?? '').match(/\{[\s\S]*\}/);
      if (jsonMatch) return JSON.parse(jsonMatch[0]);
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

    return this.createIssue({
      message,
      severity,
      confidence,
      range: {
        startLine: Number.isFinite(startLine) && startLine > 0 ? startLine : 1,
        startCol: Number.isFinite(startCol) && startCol >= 0 ? startCol : 1,
        endLine: Number.isFinite(endLine) && endLine > 0 ? endLine : (Number.isFinite(startLine) ? startLine : 1),
        endCol: Number.isFinite(endCol) && endCol >= 0 ? endCol : (Number.isFinite(startCol) ? startCol : 1)
      },
      suggestedFix: issue.remediation ? {
        description: 'Remediation',
        replacement: String(issue.remediation),
        range: {
          startLine: Number.isFinite(startLine) && startLine > 0 ? startLine : 1,
          startCol: Number.isFinite(startCol) && startCol >= 0 ? startCol : 1,
          endLine: Number.isFinite(endLine) && endLine > 0 ? endLine : (Number.isFinite(startLine) ? startLine : 1),
          endCol: Number.isFinite(endCol) && endCol >= 0 ? endCol : (Number.isFinite(startCol) ? startCol : 1)
        }
      } : undefined,
      tags: ['ai-generated', 'openai', `model:${this.model}`, 'reasoning-layer'],
      metadata: {
        source: 'openai-gpt',
        title,
        explanation,
        confidencePercent: Number.isFinite(Number(confidencePercentRaw)) ? Number(confidencePercentRaw) : undefined,
        aiReasoningRequired: issue.aiReasoningRequired,
        localDetectable: issue.localDetectable
      }
    });
  }

  mapSeverity(severity) {
    const mapping = {
      'critical': 'critical',
      'high': 'major',
      'major': 'major',
      'medium': 'minor',
      'minor': 'minor',
      'low': 'info',
      'info': 'info'
    };
    return mapping[severity?.toLowerCase()] || 'info';
  }

  getTags(issue) {
    const tags = [];
    
    if (issue.category) {
      tags.push(issue.category.toLowerCase());
    }
    
    // Add tags based on keywords in message
    const message = issue.message?.toLowerCase() || '';
    if (message.includes('sql') || message.includes('injection') || message.includes('xss')) {
      tags.push('security');
    }
    if (message.includes('performance') || message.includes('optimization')) {
      tags.push('performance');
    }
    if (message.includes('accessibility') || message.includes('a11y')) {
      tags.push('accessibility');
    }
    
    return tags;
  }

  estimateCost(tokensUsed) {
    // Rough estimate: $0.01 per 1K tokens for GPT-4 Turbo
    return (tokensUsed / 1000) * 0.01;
  }

  async health() {
    if (!this.client) {
      return { ok: false, details: 'API key not configured' };
    }

    try {
      // Test with a minimal request
      await this.client.models.retrieve(this.model);
      return { ok: true, details: { model: this.model } };
    } catch (error) {
      return { ok: false, details: error.message };
    }
  }

  get timeBudgetMs() {
    return 15000; // 15 seconds for AI calls
  }

  get priority() {
    return 30; // Lower priority than local validators
  }
}

module.exports = OpenAIGPTValidator;
