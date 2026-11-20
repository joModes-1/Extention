import { Validator, ValidatorInput, ValidatorContext, ValidatorResult } from '@ai-validator/validator-sdk';
import { UserPlan } from '@ai-validator/shared/types';
import { logger } from '../config/logger';
import { NormalizationService } from '../reasoner';
import { getWorkspaceGraphManager, WorkspaceGraphManager } from '../services/WorkspaceGraphManager';

// Re-export types
export { ValidatorResult };

const MAX_TIMEOUT_MS = 300_000;

export interface RunnerOptions {
  maxConcurrency?: number;
  timeout?: number;
  priorityMode?: boolean;
  layeredMode?: boolean; // Enable 3-layer token optimization
  chunkedMode?: boolean; // Enable chunked progressive validation for large files
  onProgress?: (progress: any) => void; // Callback for progress updates in chunked mode
  userPlan?: UserPlan;
  sequential?: boolean;
}

export async function runValidators(
  validators: Validator[],
  input: ValidatorInput,
  context: ValidatorContext,
  options: RunnerOptions = {}
): Promise<ValidatorResult[]> {
  const {
    maxConcurrency = 5,
    timeout = 0,
    priorityMode = false,
    layeredMode = false,
    chunkedMode = false,
    onProgress,
    userPlan = UserPlan.FREE
  } = options;

  const envTimeoutRaw = process.env.VALIDATOR_TIMEOUT_MS;
  const envTimeoutMs = envTimeoutRaw ? Number(envTimeoutRaw) : NaN;
  // Default to a real timeout so a stalled AI-provider call can't hang a job
  // forever — VALIDATOR_TIMEOUT_MS (env) or an explicit caller-supplied
  // `timeout` option still take precedence over this default.
  //
  // 4 min, not 90s. The review model (PLATFORM_MODEL, deepseek-v4-flash) reasons
  // before answering: measured on a 14 KB file it spent ~12.5k reasoning tokens and
  // 130s, so a 90s cap discarded the AI review of every normal-sized file and the
  // user got only lint findings, after minutes of waiting. Keep the worker's
  // Agenda lockLifetime (apps/worker/src/worker.ts) well above this, or a long call
  // outlives its lock and the job is run again.
  const DEFAULT_TIMEOUT_MS = 240_000;
  const effectiveTimeout =
    !Number.isNaN(envTimeoutMs) && envTimeoutMs > 0 && envTimeoutMs <= MAX_TIMEOUT_MS ? envTimeoutMs :
    timeout > 0 ? timeout : DEFAULT_TIMEOUT_MS;
  const timeoutsEnabled = effectiveTimeout > 0;
  logger.info('Runner timeout config', { timeoutMs: effectiveTimeout, timeoutsEnabled, layeredMode, chunkedMode });

  const results: ValidatorResult[] = [];

  // DISABLED: ProgressiveValidator blocked parallel AI validator execution
  // Consensus requires ALL AI validators to run simultaneously
  // Use standard mode or layeredMode instead for proper parallel execution
  logger.info('Chunked mode disabled - using standard parallel validation', { chunkedMode: false });

  // If layered mode is enabled, use 3-layer optimization
  if (layeredMode) {
    logger.info('Using 3-layer token-optimized validation mode');
    return runLayeredValidation(validators, input, context, options);
  } else {
    logger.info('Using standard validation mode');
  }

  // Sort validators by priority if needed (create copy to avoid mutating original)
  let sortedValidators = validators;
  if (priorityMode) {
    sortedValidators = [...validators].sort((a, b) => b.priority - a.priority);
  }

  // Split into local and remote validators
  const localValidators = sortedValidators.filter(v => !v.manifest.capabilities?.requiresNetwork);
  const remoteValidators = sortedValidators.filter(v => v.manifest.capabilities?.requiresNetwork);

  // Run local validators first (fast, no network)
  const localResults = await runBatch(localValidators, input, context, {
    maxConcurrency,
    timeout: effectiveTimeout
  });
  results.push(...localResults);

  // If local validators found critical issues, skip remote validators in some cases
  const hasCriticalIssues = localResults.some(r => 
    r.issues.some((i: any) => i.severity === 'critical')
  );

  if (hasCriticalIssues) {
    logger.warn('Critical issues found by local validators; continuing to remote validators', {
      localValidators: localValidators.length,
      remoteValidators: remoteValidators.length
    });
  }

  // Gate remote (AI) validators by plan — mirrors the check in runLayeredValidation.
  // Previously the standard path ran remote validators for all users regardless of plan (L-05).
  // BYOK users are exempt: they pay their own provider, so no platform cost is incurred.
  const isByok = !!(context as any).isByok;
  const remoteValidatorsToRun = (userPlan !== UserPlan.FREE || isByok) ? remoteValidators : [];
  if (userPlan === UserPlan.FREE && !isByok && remoteValidators.length > 0) {
    logger.info('Standard path: skipping AI validators for free plan (no BYOK)', {
      skipped: remoteValidators.length
    });
  }

  const remoteResults = await runBatch(remoteValidatorsToRun, input, context, {
    maxConcurrency: Math.min(maxConcurrency, 3),
    timeout: effectiveTimeout
  });
  results.push(...remoteResults);

  return results;
}

async function runBatch(
  validators: Validator[],
  input: ValidatorInput,
  context: ValidatorContext,
  options: { maxConcurrency: number; timeout: number }
): Promise<ValidatorResult[]> {
  const results: ValidatorResult[] = [];
  const queue = [...validators];
  const concurrency = Math.max(1, options.maxConcurrency || 1);

  async function runValidatorSafely(validator: Validator): Promise<void> {
    try {
      const result = await runSingleValidator(validator, input, context, options.timeout);
      results.push(result);
    } catch (error) {
      logger.error(`Validator ${validator.manifest.name} failed:`, error);
      const failedResult: ValidatorResult = {
        issues: [],
        metadata: {
          validatorVersion: validator.manifest.version,
          executionTime: 0,
          error: error instanceof Error ? error.message : 'Unknown error'
        }
      };
      (failedResult.metadata as any).validatorId = (validator.manifest as any)?.id;
      (failedResult.metadata as any).validatorName = validator.manifest.name;
      results.push(failedResult);
    }
  }

  async function worker(): Promise<void> {
    while (true) {
      const validator = queue.shift();
      if (!validator) return;
      await runValidatorSafely(validator);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length || 1) }, () => worker()));
  return results;
}

async function runSingleValidator(
  validator: Validator,
  input: ValidatorInput,
  context: ValidatorContext,
  timeout: number
): Promise<ValidatorResult> {
  const startTime = Date.now();
  const validatorId = (validator.manifest as any)?.id;
  logger.info('Validator start', {
    validator: validator.manifest.name,
    id: validatorId,
    requiresNetwork: validator.manifest.capabilities?.requiresNetwork
  });
  
  // Create abort controller for timeout
  const abortController = new AbortController();
  let timeoutId: NodeJS.Timeout | undefined;

  try {
    // Add abort signal to context
    const contextWithSignal: ValidatorContext = {
      ...context,
      signal: abortController.signal
    };

    const timeoutsEnabled = timeout > 0;
    if (!timeoutsEnabled) {
      logger.info('Validator timeout disabled', { validator: validator.manifest.name, id: validatorId });
    }

    const validatePromise = validator.validate(input, contextWithSignal);
    const timeoutPromise = timeoutsEnabled
      ? new Promise<never>((_, reject) => {
          timeoutId = setTimeout(() => {
            abortController.abort();
            const err: any = new Error(`Validator timed out after ${timeout}ms`);
            err.code = 'VALIDATOR_TIMEOUT';
            reject(err);
          }, timeout);
        })
      : undefined;

    let result: ValidatorResult;
    try {
      result = (await (timeoutsEnabled
        ? Promise.race([validatePromise, timeoutPromise as Promise<never>])
        : validatePromise)) as ValidatorResult;
    } finally {
      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = undefined;
      }
    }
    
    // Add execution time + identify which validator produced this result.
    // (Result metadata type is intentionally narrow; attach extra fields via `any`.)
    const existingMetadata = (result.metadata ?? {}) as any;
    (result as any).metadata = {
      ...existingMetadata,
      validatorId,
      validatorName: validator.manifest.name,
      validatorVersion: validator.manifest.version,
      executionTime: Date.now() - startTime
    };

    const metadata = (result as any).metadata || {};
    logger.info('Validator complete', {
      validator: validator.manifest.name,
      id: validatorId,
      issues: result.issues?.length ?? 0,
      ms: metadata.executionTime,
      tokensUsed: (metadata as any)?.tokensUsed
    });
    
    return result;
  } catch (error: any) {
    const executionTime = Date.now() - startTime;
    logger.error('Validator failed', {
      validator: validator.manifest.name,
      id: validatorId,
      ms: executionTime,
      error: error?.message
    });

    const failedResult: ValidatorResult = {
      issues: [],
      metadata: {
        validatorVersion: validator.manifest.version,
        executionTime,
        error: error?.message ?? 'Unknown validator error'
      }
    };
    (failedResult.metadata as any).validatorId = validatorId;
    (failedResult.metadata as any).validatorName = validator.manifest.name;
    return failedResult;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

/**
 * Run validators in 3 layers for token/network optimization
 * Layer 1: Local syntax (70% of issues) - FREE
 * Layer 2: Advanced patterns (25% of issues) - FREE  
 * Layer 3: AI consensus (5% of issues) - NETWORK
 */
async function runLayeredValidation(
  validators: Validator[],
  input: ValidatorInput,
  context: ValidatorContext,
  options: RunnerOptions
): Promise<ValidatorResult[]> {
  logger.info('Starting layered validation', { totalValidators: validators.length, userPlan: options.userPlan });
  
  const results: ValidatorResult[] = [];
  const stats = {
    layer1Issues: 0,
    layer2Issues: 0,
    layer3Issues: 0,
    totalTokensUsed: 0
  };

  const currentContent = input.content;

  // Categorize validators by whether they need network access.
  // Layer 1 should include *all* local validators (ESLint, TypeScript, dependency-cruiser, etc.).
  const localValidators = validators.filter(v => !v.manifest.capabilities?.requiresNetwork);
  const aiValidators = validators.filter(v => v.manifest.capabilities?.requiresNetwork);

  logger.info('Validator distribution', { layer1: localValidators.length, layer2: 0, layer3: aiValidators.length });

  // ===== LAYER 1: Local Validators =====
  logger.info('Layer 1: Running local validators');
  const layer1Start = Date.now();
  const layer1Results = await runBatch(
    localValidators, 
    { ...input, content: currentContent }, 
    context, 
    {
      maxConcurrency: 5,
      timeout: (() => {
        const envTimeoutRaw = process.env.VALIDATOR_TIMEOUT_MS;
        const envTimeoutMs = envTimeoutRaw ? Number(envTimeoutRaw) : NaN;
        const DEFAULT_TIMEOUT_MS = 30000;
        return !Number.isNaN(envTimeoutMs) && envTimeoutMs > 0 && envTimeoutMs <= MAX_TIMEOUT_MS ? envTimeoutMs : DEFAULT_TIMEOUT_MS;
      })()
    }
  );
  results.push(...layer1Results);
  const layer1IssueCount = layer1Results.reduce((sum, r) => sum + (r.issues?.length || 0), 0);
  stats.layer1Issues = layer1IssueCount;
  logger.info(`Layer 1 complete in ${Date.now() - layer1Start}ms, found ${layer1IssueCount} issues`);

  
  // NOTE: We NO LONGER stop execution based on critical issues
  // All layers should run to catch their specific types of issues
  const hasCriticalIssues = layer1Results.some(r =>
    r.issues.some((i: any) => i.severity === 'critical')
  );
  
  // Log critical issues for awareness but continue with all layers
  if (hasCriticalIssues) {
    logger.warn('Critical issues found in Layer 1, continuing to other layers');
  }

  // Layer 2 (pattern validators) is not implemented — no validator type fills it.
  // Layer 3: AI Validators (5% of complex issues - PAID)
  // Run if: 
  // 1. User plan allows it
  // 2. AI validators are available
  // 3. Privacy mode doesn't explicitly block it
  const shouldRunAI = 
    (options.userPlan !== 'free') &&
    (aiValidators.length > 0);

  logger.info('Layer 3 AI consensus check', { shouldRunAI, planAllows: options.userPlan !== 'free', validatorsAvailable: aiValidators.length > 0 });

  if (shouldRunAI) {
    logger.info('Layer 3: Running AI validators', { models: aiValidators.map(v => v.manifest.name) });
    
    const layer3Start = Date.now();
    
    // Get or create workspace graph manager
    const workspaceGraphManager = getWorkspaceGraphManager(context.workspaceRoot || process.cwd());
    
    // Update workspace graph with current file
    await workspaceGraphManager.updateFile(input.fileName || 'unknown.ts', currentContent);
    
    // Get affected subgraph (includes cross-file dependencies)
    const affectedSubgraph = workspaceGraphManager.getAffectedSubgraph(input.fileName || 'unknown.ts');
    
    // Use pre-built workspace graph summary from context if available (multi-file mode)
    // Otherwise get from manager (single-file mode)
    const workspaceGraphSummary = (context as any).workspaceGraphSummary || workspaceGraphManager.getGraphSummary();
    
    if ((context as any).workspaceGraphSummary) {
      logger.info('Using pre-built workspace graph from multi-file context', {
        totalFiles: workspaceGraphSummary.totalFiles,
        totalNodes: workspaceGraphSummary.totalNodes,
        totalEdges: workspaceGraphSummary.totalEdges
      });
    }
    
    // Create a new instance per request to avoid state pollution
    const normalizationService = new NormalizationService();

    const programGraph = await normalizationService.buildProgramGraphFromContent(currentContent, input.fileName, input.language);
    const layer1AllIssues = layer1Results.flatMap(r => (r as any)?.issues ?? []);
    const programGraphSummary = normalizationService.buildProgramGraphSummary(programGraph);
    
    // DEBUG: Log if file graph is empty
    if (!programGraphSummary || programGraphSummary.nodeCount === 0) {
      logger.info('File graph is empty - debugging', {
        fileName: input.fileName,
        contentLength: currentContent?.length || 0,
        hasContent: !!currentContent,
        language: input.language,
        programGraphExists: !!programGraph,
        programGraphNodes: programGraph?.nodes?.length || 0
      });
    }
    // Get issue-based slices AND semantic compressed function slices
    const issueBasedSlices = normalizationService.buildProgramGraphSlicesForIssues(programGraph, layer1AllIssues);
    const semanticSlices = normalizationService.buildSemanticSlices(programGraph, 15);
    // Combine: issue slices first, then semantic function slices
    const programGraphSlices = [...issueBasedSlices, ...semanticSlices];
    
    // Enhanced logging for slices
    logger.info('Slice Analysis (with Workspace Graph)', {
      issueBasedCount: issueBasedSlices.length,
      semanticCount: semanticSlices.length,
      totalSlices: programGraphSlices.length,
      fileName: input.fileName,
      lineCount: programGraphSummary?.lineCount || 0,
      nodeCount: programGraphSummary?.nodeCount || 0,
      edgeCount: programGraphSummary?.edgeCount || 0,
      // New workspace graph metrics
      workspaceTotalNodes: workspaceGraphSummary.totalNodes,
      workspaceTotalFiles: workspaceGraphSummary.totalFiles,
      workspaceTotalEdges: workspaceGraphSummary.totalEdges,
      affectedFiles: affectedSubgraph.impactedFiles.length,
      impactedFilesList: affectedSubgraph.impactedFiles
    });
    
    // Log each slice detail
    programGraphSlices.forEach((slice, index) => {
      const isSemantic = (slice as any).semantics !== undefined;
      
      if (isSemantic) {
        // Semantic slice logging
        logger.info(`Slice ${index + 1}/${programGraphSlices.length}`, {
          type: 'semantic',
          function: (slice as any).function,
          lines: (slice as any).lines,
          lineCount: (slice as any).lineCount,
          complexity: (slice as any).complexity,
          exported: (slice as any).exported,
          isAsync: (slice as any).isAsync,
          calls: ((slice as any).semantics?.calls || []).length,
          hasAsync: (slice as any).semantics?.hasAsync,
          snippetPreview: (slice as any).codeSnippet?.substring(0, 60) + '...'
        });
      }
    });
    // Enhanced context for AI collaboration
    const aiContext = {
      ...context,
      collaborativeMode: true,
      instruction: `You are analyzing code with FULL WORKSPACE CONTEXT. 

CRITICAL: You have access to a WORKSPACE GRAPH that shows:
- All functions across the entire codebase
- Cross-file dependencies (imports, function calls between files)
- Which files are affected by changes

USE THE GRAPH TO DETECT:
1. Cross-file bugs: function calls that go to non-existent functions
2. Import errors: broken imports or missing dependencies
3. Duplicate logic: same function names across files
4. System-wide patterns: how this file fits into the larger architecture

The workspaceGraph.affectedSubgraph shows files connected to this one via imports/calls.
The workspaceGraph.summary shows overall codebase statistics.

DO NOT just analyze this file in isolation. Use the graph to understand:
- "Who calls this function?"
- "What files does this depend on?"
- "Is this function used anywhere else?"

Report genuine errors or quality issues. If no issues remain, return empty issues array.`,
      previousLayers: {
        layer1Issues: stats.layer1Issues,
        layer2Issues: stats.layer2Issues,
        processedContent: currentContent
      },
      programGraph,
      programGraphSummary,
      programGraphSlices,
      // NEW: Workspace-level graph context for cross-file intelligence
      workspaceGraph: {
        summary: workspaceGraphSummary,
        affectedSubgraph: {
          nodes: affectedSubgraph.nodes,
          edges: affectedSubgraph.edges,
          impactedFiles: affectedSubgraph.impactedFiles
        }
      }
    };
    
    // LOG: What we're sending to AI (always log this for verification)
    logger.info('=== AI CONTEXT BEING SENT ===', {
      fileName: input.fileName,
      fileGraph: {
        nodes: programGraphSummary?.nodeCount || 0,
        edges: programGraphSummary?.edgeCount || 0,
        slices: programGraphSlices.length
      },
      workspaceGraph: {
        totalFiles: workspaceGraphSummary.totalFiles,
        totalNodes: workspaceGraphSummary.totalNodes,
        totalEdges: workspaceGraphSummary.totalEdges,
        affectedFiles: affectedSubgraph.impactedFiles.length,
        impactedFiles: affectedSubgraph.impactedFiles,
        nodesByKind: workspaceGraphSummary.nodesByKind,
        edgesByKind: workspaceGraphSummary.edgesByKind
      },
      aiInstruction: aiContext.instruction.substring(0, 200) + '...'
    });
    
    // Env-gated debug: show exactly what AI validators receive
    if (process.env.DEBUG_PROGRAM_GRAPH) {
      const summary = aiContext.programGraphSummary;
      const snapshot = {
        fileName: summary?.fileName,
        language: summary?.language,
        lineCount: summary?.lineCount,
        nodeCount: summary?.nodeCount ?? 0,
        edgeCount: summary?.edgeCount ?? 0,
        sliceCount: Array.isArray((aiContext as any).programGraphSlices) ? (aiContext as any).programGraphSlices.length : 0,
        edgeKinds: summary?.edgeKinds ?? []
      };
      console.log('[DEBUG_PROGRAM_GRAPH] AI context snapshot (Layer 3)', snapshot);
    }
    
    // Run AI validators in parallel for collaborative analysis
    const aiResults = await runBatch(
      aiValidators, 
      { ...input, content: currentContent }, 
      aiContext, 
      {
        maxConcurrency: 3, // Run up to 3 AI models in parallel
        timeout: 30000
      }
    );
    
    // Log each AI validator result individually for transparency
    aiResults.forEach((result, index) => {
      const md = (result as any).metadata || {};
      const validatorName = aiValidators[index]?.manifest?.name || `AI-${index}`;
      const validatorId = md.validatorId || md.model || 'unknown';
      const tokensUsed = md.tokensUsed || 0;
      const status = md.skipped ? 'skipped' : (md.error ? 'failed' : 'succeeded');
      const issueCount = result.issues?.length || 0;
      const error = md.error || null;
      
      logger.info(`AI Validator Result: ${validatorName}`, {
        validatorId,
        status,
        issues: issueCount,
        tokensUsed,
        model: md.model,
        isRealClaude: md.isRealClaude,
        error: error,
        executionTime: md.executionTime
      });
    });
    
    
    // Return all issues from all AI validators
    results.push(...aiResults);
    
    stats.layer3Issues = aiResults.reduce((sum, r) => sum + (r.issues?.length || 0), 0);
    stats.totalTokensUsed = aiResults.reduce((sum, r) =>
      sum + (Number((r.metadata as any)?.tokensUsed) || 0),
      0
    );

    logger.info(`Layer 3 complete in ${Date.now() - layer3Start}ms, found ${stats.layer3Issues} issues`, {
      tokensUsed: stats.totalTokensUsed
    });
  } else {
    logger.info('Layer 3: Skipped - conditions not met');
  }

  
  logger.info(`Layered validation complete: L1=${stats.layer1Issues}, L2=${stats.layer2Issues}, L3=${stats.layer3Issues}, TokensUsed=${stats.totalTokensUsed}`);
  
  // Mark validation as complete with layer information
  results.forEach(result => {
    if (!result.metadata) {
      result.metadata = {
        executionTime: Date.now() - layer1Start
      };
    }
    (result.metadata as any).validationComplete = true;
    (result.metadata as any).layersCompleted = 'layer1,layer2,layer3';
  });
  
  return results;
}
