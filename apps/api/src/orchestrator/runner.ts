import { Validator, ValidatorInput, ValidatorContext, ValidatorResult } from '@ai-validator/validator-sdk';
import { UserPlan } from '@ai-validator/shared/types';
import { logger } from '../config/logger';
import { AIFixEngine } from '../services/autostart'; // Using AI Fix Engine
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { NormalizationService } from '../reasoner';
import { ProgressiveValidator } from '../services';

// Re-export types
export { ValidatorResult };

export interface RunnerOptions {
  maxConcurrency?: number;
  timeout?: number;
  priorityMode?: boolean;
  layeredMode?: boolean; // Enable 3-layer token optimization
  chunkedMode?: boolean; // Enable chunked progressive validation for large files
  onProgress?: (progress: any) => void; // Callback for progress updates in chunked mode
  userPlan?: UserPlan;
  sequential?: boolean; // Enable sequential Layer 1→Fix→Layer 2→Fix→Layer 3→Rewrite
  autoFixEngine?: AIFixEngine; // For sequential mode using AI Fix Engine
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
  const envTimeoutMs = envTimeoutRaw != null && envTimeoutRaw !== '' ? Number(envTimeoutRaw) : undefined;
  const effectiveTimeout = envTimeoutMs != null && !Number.isNaN(envTimeoutMs) ? envTimeoutMs : timeout;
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
  if (priorityMode) {
    validators = [...validators].sort((a, b) => b.priority - a.priority);
  }

  // Split into local and remote validators
  const localValidators = validators.filter(v => !v.manifest.capabilities?.requiresNetwork);
  const remoteValidators = validators.filter(v => v.manifest.capabilities?.requiresNetwork);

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

  if (hasCriticalIssues && context.privacyMode === 'local-only') {
    logger.info('Skipping remote validators due to critical issues and privacy mode');
    return results;
  }

  // Run remote validators
  const remoteResults = await runBatch(remoteValidators, input, context, {
    maxConcurrency: Math.min(maxConcurrency, 3), // Limit concurrent remote calls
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
  const running = new Set<Promise<void>>();

  while (queue.length > 0 || running.size > 0) {
    // Start new validators up to concurrency limit
    while (running.size < options.maxConcurrency && queue.length > 0) {
      const validator = queue.shift()!;
      
      const promise = runSingleValidator(validator, input, context, options.timeout)
        .then(result => {
          results.push(result);
        })
        .catch(error => {
          logger.error(`Validator ${validator.manifest.name} failed:`, error);
          // Add empty result for failed validator
          const failedResult: ValidatorResult = {
            issues: [],
            metadata: {
              validatorVersion: validator.manifest.version,
              executionTime: 0,
              error: error.message
            }
          };
          (failedResult.metadata as any).validatorId = (validator.manifest as any)?.id;
          (failedResult.metadata as any).validatorName = validator.manifest.name;
          results.push(failedResult);
        });
      
      // Store wrapper with completion tracking
      const wrappedPromise = promise.then(() => {}).finally(() => {
        running.delete(wrappedPromise);
      });
      running.add(wrappedPromise);
    }

    // Wait for at least one to complete
    if (running.size > 0) {
      await Promise.race(running);
    }
  }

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

    const validatePromise = validator.validate(input, contextWithSignal);

    // Run validator (optional hard timeout)
    const result = (await (timeoutsEnabled
      ? Promise.race([validatePromise, timeoutPromise as Promise<never>])
      : validatePromise)) as ValidatorResult;
    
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
  logger.info('Starting layered validation', { totalValidators: validators.length, userPlan: options.userPlan, sequential: options.sequential || false });
  
  const results: ValidatorResult[] = [];
  const stats = {
    layer1Issues: 0,
    layer2Issues: 0,
    layer3Issues: 0,
    totalTokensUsed: 0
  };

  // Store original content for sequential processing
  let currentContent = input.content;
  const codeVersions: string[] = [currentContent];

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
        const envTimeoutMs = envTimeoutRaw != null && envTimeoutRaw !== '' ? Number(envTimeoutRaw) : undefined;
        const effectiveTimeout = envTimeoutMs != null && !Number.isNaN(envTimeoutMs) ? envTimeoutMs : 0;
        return effectiveTimeout;
      })()
    }
  );
  results.push(...layer1Results);
  const layer1IssueCount = layer1Results.reduce((sum, r) => sum + (r.issues?.length || 0), 0);
  stats.layer1Issues = layer1IssueCount;
  logger.info(`Layer 1 complete in ${Date.now() - layer1Start}ms, found ${layer1IssueCount} issues`);

  
  // Apply Layer 1 fixes if sequential mode
  if (options.sequential && options.autoFixEngine) {
    logger.info('Applying Layer 1 fixes...');
    currentContent = await applyLayerFixes(
      options.autoFixEngine,
      input.fileName || 'temp.js',
      currentContent,
      layer1Results,
      'layer1-syntax'
    );
    codeVersions.push(currentContent);
  }
  
  // NOTE: We NO LONGER stop execution based on critical issues
  // All layers should run to catch their specific types of issues
  const hasCriticalIssues = layer1Results.some(r =>
    r.issues.some((i: any) => i.severity === 'critical')
  );
  
  if (hasCriticalIssues) {
    logger.warn('Critical issues found in Layer 1, continuing to other layers');
  }

  // ===== LAYER 2: Pattern Validators =====
  // Not currently implemented as a separate category in this repo.
  logger.info('Layer 2: Skipped - no pattern validator category configured');

  // Layer 3: AI Validators (5% of complex issues - PAID)
  // Run if: 
  // 1. User plan allows it
  // 2. AI validators are available
  // 3. Privacy mode doesn't explicitly block it
  const privacyAllowsAI = !context.privacyMode || context.privacyMode !== 'local-only';
  const shouldRunAI = 
    (options.userPlan !== 'free') &&
    (aiValidators.length > 0) &&
    privacyAllowsAI;

  logger.info('Layer 3 AI consensus check', { shouldRunAI, planAllows: options.userPlan !== 'free', validatorsAvailable: aiValidators.length > 0, privacyAllows: privacyAllowsAI });

  if (shouldRunAI) {
    logger.info('Layer 3: Running AI validators', { models: aiValidators.map(v => v.manifest.name) });
    
    const layer3Start = Date.now();
    
    // Create a new instance per request to avoid state pollution
    const normalizationService = new NormalizationService();

    const programGraph = await normalizationService.buildProgramGraphFromContent(currentContent, input.fileName, input.language);
    const layer1AllIssues = layer1Results.flatMap(r => (r as any)?.issues ?? []);
    const programGraphSummary = normalizationService.buildProgramGraphSummary(programGraph);
    // Get issue-based slices AND semantic compressed function slices
    const issueBasedSlices = normalizationService.buildProgramGraphSlicesForIssues(programGraph, layer1AllIssues);
    const semanticSlices = normalizationService.buildSemanticSlices(programGraph, 15);
    // Combine: issue slices first, then semantic function slices
    const programGraphSlices = [...issueBasedSlices, ...semanticSlices];
    
    // Enhanced logging for slices
    logger.info('Slice Analysis', {
      issueBasedCount: issueBasedSlices.length,
      semanticCount: semanticSlices.length,
      totalSlices: programGraphSlices.length,
      fileName: input.fileName,
      lineCount: programGraphSummary?.lineCount || 0,
      nodeCount: programGraphSummary?.nodeCount || 0,
      edgeCount: programGraphSummary?.edgeCount || 0
    });
    
    // Log each slice detail
    programGraphSlices.forEach((slice, index) => {
      const isSemantic = (slice as any).semantics !== undefined;
      const isIssueBased = (slice as any).graph !== undefined;
      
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
      } else if (isIssueBased) {
        // Issue-based slice logging (legacy format)
        const graph = (slice as any).graph || {};
        const issue = (slice as any).issue || {};
        const enclosingFn = (slice as any).context?.enclosingFunction;
        
        logger.info(`Slice ${index + 1}/${programGraphSlices.length}`, {
          type: 'issue-based',
          sliceId: (slice as any).sliceId,
          issueType: (slice as any).issueType,
          nodes: (graph.nodes || []).length,
          edges: (graph.edges || []).length,
          lineRange: `${(slice as any).authoritativeRange?.startLine || '?'} - ${(slice as any).authoritativeRange?.endLine || '?'}`,
          enclosingFunction: enclosingFn?.name || enclosingFn?.id || 'N/A',
          issueMessage: issue.message ? issue.message.substring(0, 60) + (issue.message.length > 60 ? '...' : '') : 'N/A'
        });
      }
    });
    // Enhanced context for AI collaboration
    const aiContext = {
      ...context,
      collaborativeMode: true,
      instruction: `Analyze this code processed by syntax and pattern validators. 
                   Find ALL remaining errors, quality issues, and suggest complete enhanced solution.`,
      previousLayers: {
        layer1Issues: stats.layer1Issues,
        layer2Issues: stats.layer2Issues,
        processedContent: currentContent
      },
      programGraph,
      programGraphSummary,
      programGraphSlices
    };
    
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
        timeout: 0
      }
    );
    
    // Log each AI validator result individually for transparency
    aiResults.forEach((result, index) => {
      const md = (result as any).metadata || {};
      const validatorName = aiValidators[index]?.manifest?.name || `AI-${index}`;
      const validatorId = md.validatorId || md.model || 'unknown';
      const tokensUsed = md.tokensUsed || 0;
      const status = result.status || 'unknown';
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
    
    
    if (options.sequential && aiResults.length > 0) {
      // AI Collaborative Consensus: Pick the best solution
      logger.info('Running AI consensus algorithm...');
      const bestSolution = selectBestAISolution(aiResults);
      
      if (bestSolution && options.autoFixEngine) {
        logger.info(`Best solution selected from: ${bestSolution.source}`);
        logger.info('Sending winning solution to AI Fix Engine...');
        
        currentContent = await applyAISolution(
          options.autoFixEngine,
          input.fileName || 'temp.js',
          currentContent,
          bestSolution,
          'layer3-ai-consensus'
        );
        codeVersions.push(currentContent);
        logger.info('Layer 3 AI consensus solution applied!');
      }
    } else {
      // Non-sequential: return all issues from all AI validators
      // Instead of filtering by consensus, we want to see ALL issues found by ALL AI models
      results.push(...aiResults);
    }
    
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

  
  if (options.sequential) {
    logger.info('Sequential processing complete', { versions: codeVersions.length });
    
    // Add final enhanced content to results metadata
    if (codeVersions.length > 1) {
      results.forEach(result => {
        if (result.metadata) {
          (result.metadata as any).sequentialVersions = codeVersions;
          (result.metadata as any).finalEnhancedCode = codeVersions[codeVersions.length - 1];
        }
      });
    }
  }
  
  logger.info(`Layered validation complete: L1=${stats.layer1Issues}, L2=${stats.layer2Issues}, L3=${stats.layer3Issues}, TokensUsed=${stats.totalTokensUsed}, Sequential=${options.sequential || false}`);
  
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

// Helper function to apply fixes between layers
async function applyLayerFixes(
  autoFixEngine: AIFixEngine,
  fileName: string,
  content: string,
  results: ValidatorResult[],
  source: string
): Promise<string> {
  const allIssues = results.flatMap(r => r.issues);
  const fixableIssues = allIssues.filter(issue => issue.suggestedFix);
  
  if (fixableIssues.length === 0) {
    return content;
  }

  // Create temp file (cross-platform)
  const tempDir = os.tmpdir();
  const tempFile = path.join(tempDir, `${path.basename(fileName)}-${Date.now()}`);
  await fs.writeFile(tempFile, content);
  
  // Queue and apply fixes
  return new Promise((resolve) => {
    // Set AI Fix Engine to auto mode for immediate processing
    autoFixEngine.setMode('auto');
    
    const timeout = setTimeout(() => {
      console.warn(`⚠️ [RUNNER] Fix application timeout for ${tempFile}`);
      resolve(content); // fallback to original on timeout
    }, 5000);
    
    const onApplied = (data: any) => {
      if (data.file === tempFile) {
        clearTimeout(timeout);
        autoFixEngine.removeListener('fixesApplied', onApplied);
        autoFixEngine.removeListener('error', onError);
        
        fs.readFile(tempFile, 'utf-8')
          .then(fixed => {
            fs.unlink(tempFile); // cleanup
            resolve(fixed);
          })
          .catch(() => resolve(content));
      }
    };
    
    const onError = (error: any) => {
      if (error.file === tempFile) {
        clearTimeout(timeout);
        autoFixEngine.removeListener('fixesApplied', onApplied);
        autoFixEngine.removeListener('error', onError);
        console.error(`❌ [RUNNER] Fix application error: ${error.error}`);
        resolve(content); // fallback to original on error
      }
    };
    
    autoFixEngine.on('fixesApplied', onApplied);
    autoFixEngine.on('error', onError);
    
    // Queue the fixes
    autoFixEngine.queueFixes(tempFile, fixableIssues, 10, source);
  });
}

// Helper function to select best AI solution from collaborative consensus
function selectBestAISolution(aiResults: ValidatorResult[]): any | null {
  if (aiResults.length === 0) return null;
  
  const solutions = aiResults.map((result, index) => ({
    source: (result.metadata as any)?.validatorName || `AI-${index + 1}`,
    content: (result.metadata as any)?.enhancedCode || (result.metadata as any)?.rewrite,
    issues: result.issues,
    confidence: (result.metadata as any)?.confidence || 0.8,
    qualityScore: calculateQualityScore(result),
    tokensUsed: Number((result.metadata as any)?.tokensUsed) || 0
  })).filter(s => s.content);
  
  if (solutions.length === 0) return null;
  
  // AI Consensus Algorithm: Pick best solution based on multiple factors
  const scoredSolutions = solutions.map(solution => ({
    ...solution,
    totalScore: (
      solution.qualityScore * 0.4 +           // 40% quality
      solution.confidence * 0.3 +             // 30% confidence  
      (solution.issues.length > 0 ? 0.2 : 0) + // 20% found additional issues
      (1 - Math.min(1, solution.tokensUsed / 8000)) * 0.1 // 10% token efficiency
    )
  }));
  
  // Sort by total score and return the best
  scoredSolutions.sort((a, b) => b.totalScore - a.totalScore);
  
  logger.debug('AI Solution Scores:', { scores: scoredSolutions.map(s => ({ source: s.source, score: s.totalScore })) });
  
  return scoredSolutions[0];
}

// Calculate quality score for AI solution
function calculateQualityScore(result: ValidatorResult): number {
  const issues = result.issues || [];
  const criticalIssues = issues.filter(i => i.severity === 'critical').length;
  const majorIssues = issues.filter(i => i.severity === 'major').length;
  const minorIssues = issues.filter(i => i.severity === 'minor').length;
  
  // Higher score for finding more issues (means better analysis)
  const issueScore = Math.min(100, (criticalIssues * 20 + majorIssues * 10 + minorIssues * 5));
  
  // Bonus for having enhanced code or suggestions
  const enhancementBonus = (result.metadata as any)?.enhancedCode ? 20 : 0;
  
  return Math.min(100, issueScore + enhancementBonus);
}

// Apply the winning AI solution via AI Fix Engine
async function applyAISolution(
  autoFixEngine: AIFixEngine,
  fileName: string,
  content: string,
  solution: any,
  source: string
): Promise<string> {
  if (!solution.content) {
    return content;
  }

  // Create temp file with current content (cross-platform)
  const tempDir = os.tmpdir();
  const tempFile = path.join(tempDir, `${path.basename(fileName)}-ai-${Date.now()}`);
  await fs.writeFile(tempFile, content);
  
  // Create a "fix" that replaces entire content with AI solution
  const completeFix = {
    id: `ai-consensus-${Date.now()}`,
    type: 'code' as any,
    source: solution.source,
    severity: 'major' as any,
    confidence: solution.confidence,
    message: 'AI Collaborative Consensus Enhancement',
    range: { startLine: 1, startCol: 1, endLine: 999999, endCol: 1 },
    suggestedFix: {
      description: `Complete code enhancement from ${solution.source}`,
      replacement: solution.content,
      range: { startLine: 1, startCol: 1, endLine: 999999, endCol: 1 }
    },
    tags: ['ai-consensus', 'quality-enhancement', 'production-ready']
  } as any;
  
  // Queue the complete solution as a fix
  return new Promise((resolve) => {
    // Set AI Fix Engine to auto mode for immediate processing
    autoFixEngine.setMode('auto');
    
    const timeout = setTimeout(() => {
      console.warn(`⚠️ [RUNNER] AI solution application timeout for ${tempFile}`);
      resolve(content); // fallback to original on timeout
    }, 10000); // Longer timeout for AI solutions
    
    const onApplied = (data: any) => {
      if (data.file === tempFile) {
        clearTimeout(timeout);
        autoFixEngine.removeListener('fixesApplied', onApplied);
        autoFixEngine.removeListener('error', onError);
        
        fs.readFile(tempFile, 'utf-8')
          .then(enhanced => {
            fs.unlink(tempFile); // cleanup
            resolve(enhanced);
          })
          .catch(() => resolve(content));
      }
    };
    
    const onError = (error: any) => {
      if (error.file === tempFile) {
        clearTimeout(timeout);
        autoFixEngine.removeListener('fixesApplied', onApplied);
        autoFixEngine.removeListener('error', onError);
        console.error(`❌ [RUNNER] AI solution application error: ${error.error}`);
        resolve(content); // fallback to original on error
      }
    };
    
    autoFixEngine.on('fixesApplied', onApplied);
    autoFixEngine.on('error', onError);
    
    // Queue the AI solution
    autoFixEngine.queueFixes(tempFile, [completeFix], 10, source);
  });
}


/**
 * Build consensus from multiple AI validator results
 */
function buildConsensus(aiResults: ValidatorResult[]): ValidatorResult {
  if (aiResults.length === 0) {
    return { issues: [], metadata: { executionTime: 0 } };
  }

  const allIssues: Map<string, { issue: any, votes: number }> = new Map();
  
  // Count votes for each issue
  for (const result of aiResults) {
    for (const issue of result.issues) {
      const key = `${issue.message}-${issue.range?.startLine || 0}`;
      if (allIssues.has(key)) {
        allIssues.get(key)!.votes++;
      } else {
        allIssues.set(key, { issue, votes: 1 });
      }
    }
  }

  // Filter by consensus (majority)
  const consensusThreshold = Math.ceil(aiResults.length / 2);
  const consensusIssues = Array.from(allIssues.values())
    .filter(item => item.votes >= consensusThreshold)
    .map(item => ({
      ...item.issue,
      confidence: Math.min(item.issue.confidence * (item.votes / aiResults.length) * 1.2, 1.0),
      metadata: {
        ...item.issue.metadata,
        consensus: true,
        votes: item.votes,
        totalValidators: aiResults.length
      }
    }));

  return {
    issues: consensusIssues,
    metadata: {
      validatorVersion: 'consensus-1.0.0',
      executionTime: Math.max(...aiResults.map(r => r.metadata?.executionTime || 0))
    } as any
  };
}
