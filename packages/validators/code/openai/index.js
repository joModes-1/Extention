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

class GroqDeepSeekValidator extends Validator {
  constructor(config = {}) {
    super();
    this.manifest = {
      name: 'groq-llama-70b',
      version: '1.0.0',
      type: 'code',
      source: 'groq-llama-70b',
      capabilities: {
        supportsIncremental: true,
        supportsFixes: true,
        requiresNetwork: true,
        requiresModel: 'llama-3.3-70b-versatile',
        supportedLanguages: ['javascript', 'typescript', 'python', 'java', 'go', 'rust', 'c++', 'jsx', 'tsx']
      },
      description: 'Groq Llama 3.3 70B AI-powered code validation with advanced reasoning'
    };

    // Initialize Groq client if API key is provided
    if (config.apiKey || process.env.GROQ_API_KEY) {
      this.client = new OpenAI({
        apiKey: config.apiKey || process.env.GROQ_API_KEY,
        baseURL: 'https://api.groq.com/openai/v1'
      });
    }

    const envModel = process.env.GROQ_MODEL_REASONING;
    const envTemp = process.env.GROQ_TEMPERATURE;
    const envMaxTokens = process.env.GROQ_MAX_TOKENS;
    this.model = config.model || envModel || 'llama-3.3-70b-versatile';
    this.temperature = config.temperature ?? (envTemp !== undefined ? Number(envTemp) : 0.2);
    this.maxTokens = config.maxTokens ?? (envMaxTokens !== undefined ? Number(envMaxTokens) : 4096);
  }

  async validate(input, context) {
    if (!this.client) {
      return { issues: [], metadata: { error: 'Groq API key not configured' } };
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

    try {
      if (context && (context.programGraphSlices || context.programGraph)) {
        const useSlices = Array.isArray(context.programGraphSlices);
        const endLineFallback = Number(context.programGraphSummary?.lineCount ?? context.programGraph?.lineCount ?? 1);

        const runOnce = async (mode) => {
          const promptData = useSlices
            ? this.buildSliceReasoningPrompt(input, context.programGraphSummary, context.programGraphSlices, mode)
            : { prompt: this.buildGraphPrompt(input, context.programGraph), slicesUsed: null };

          const completion = await this.client.chat.completions.create({
            model: this.model,
            messages: [
              { role: 'system', content: AI_REASONING_SYSTEM_PROMPT },
              { role: 'user', content: promptData.prompt }
            ],
            temperature: this.temperature,
            max_tokens: this.maxTokens,
            response_format: { type: 'json_object' }
          });

          tokensUsed += completion.usage?.total_tokens || 0;
          const response = this.parseResponse(completion.choices?.[0]?.message?.content);

          if (!useSlices) {
            const seen = new Set();
            if (response.issues && Array.isArray(response.issues)) {
              for (const issue of response.issues) {
                const mapped = this.mapAiIssueToSdkIssue(issue, { startLine: 1, endLine: endLineFallback, text: '' });
                if (!mapped) continue;
                const dedupeKey = `${mapped.range?.startLine ?? 1}:${mapped.message}`;
                if (seen.has(dedupeKey)) continue;
                seen.add(dedupeKey);
                issues.push(mapped);
              }
            }
            return;
          }

          const assessments = Array.isArray(response.assessments) ? response.assessments : [];
          const sliceById = promptData.slicesUsed?.sliceById ?? new Map();
          for (const item of assessments) {
            const mapped = this.mapSliceAssessmentToSdkIssue(item, sliceById);
            if (mapped) issues.push(mapped);
          }
        };

        try {
          await runOnce({ mode: 'normal' });
        } catch (err) {
          if (useSlices && is413(err)) {
            try {
              await runOnce({ mode: 'recovery' });
            } catch (err2) {
              console.error('Groq validation error (413 retry failed):', err2);
              return {
                issues: [],
                status: 'succeeded',
                metadata: {
                  skipped: true,
                  reason: 'AI enrichment skipped after 413 retry failure',
                  error: String(err2?.message ?? err2),
                  validatorVersion: this.manifest.version,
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

        return {
          issues,
          status: 'succeeded',
          metadata: {
            validatorVersion: this.manifest.version,
            executionTime: Date.now() - startTime,
            tokensUsed,
            model: this.model
          }
        };
      }
    } catch (error) {
      console.error('Groq validation error:', error);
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
        model: this.model,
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
    const buildPrompt = (slices) => {
      const summaryJson = JSON.stringify(summaryObj);
      const slicesJson = JSON.stringify(slices);
      return `You are given program-graph slices extracted from file: ${fileName} (${language}).

CRITICAL RULES:
- Reason ONLY about the provided slices.
- Do NOT discover new issues.
- Do NOT change or invent ranges.
- Do NOT merge slices.
- You MUST reference the provided sliceId and issueId.
- The slice.authoritativeRange is the only valid location.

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
  ]
}

The assessments array MUST contain one entry per provided slice, and MUST NOT contain any extra entries.`;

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
    const normal = process.env.AI_MAX_PROMPT_CHARS != null && process.env.AI_MAX_PROMPT_CHARS !== ''
      ? Number(process.env.AI_MAX_PROMPT_CHARS)
      : 22000;
    const normalSafe = Number.isFinite(normal) && normal > 1000 ? normal : 22000;
    if (mode?.mode === 'recovery') {
      const reduced = process.env.AI_MAX_PROMPT_CHARS_RETRY != null && process.env.AI_MAX_PROMPT_CHARS_RETRY !== ''
        ? Number(process.env.AI_MAX_PROMPT_CHARS_RETRY)
        : Math.floor(normalSafe * 0.6);
      return Number.isFinite(reduced) && reduced > 1000 ? reduced : Math.floor(normalSafe * 0.6);
    }
    return normalSafe;
  }

  truncateSlicesForPrompt(slicesArr, maxPromptChars, mode, buildPrompt) {
    const edgeKindPriority = ['cfg', 'dfg', 'defines', 'uses', 'call', 'await', 'event', 'state_write', 'state_read', 'contains'];
    const maxSlices = mode?.mode === 'recovery' ? 8 : 25;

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
      const initialCap = mode?.mode === 'recovery' ? 40 : 120;
      edgeCap = initialCap;
      while (edgeCap >= 1) {
        const attempt = build(allowedKinds, edgeCap, compactMode);
        built = attempt;
        if (built.size <= maxPromptChars) break;
        edgeCap = Math.max(1, Math.floor(edgeCap * 0.7));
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
    if (!slice || slice.issueId !== issueId) return null;

    const assessment = item.assessment ?? {};
    const falsePositive = Boolean(assessment.falsePositive);
    const severity = falsePositive ? 'info' : this.mapSeverity(assessment.severity);

    const ar = slice.authoritativeRange ?? {};
    const startLine = Number(ar.startLine ?? 1);
    const endLine = Number(ar.endLine ?? startLine);
    const startCol = Number(ar.startCol ?? 1);
    const endCol = Number(ar.endCol ?? startCol);

    const title = `AI assessment (${slice.issueType ?? 'issue'})`;
    const parts = [
      slice?.issue?.message ? String(slice.issue.message) : '',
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
        issueType: slice.issueType,
        authoritativeRange: slice.authoritativeRange,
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
      return { issues: [], summary: content };
    } catch (error) {
      console.error('Failed to parse Groq response:', error);
      return { issues: [], summary: content };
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
      tags: ['ai-generated', 'groq', 'groq-llama-70b', 'reasoning-layer'],
      metadata: {
        model: this.model,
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

module.exports = GroqDeepSeekValidator;
