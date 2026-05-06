"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.runValidators = runValidators;
const types_1 = require("@ai-validator/shared/types");
const logger_1 = require("../config/logger");
const reasoner_1 = require("../reasoner");
const WorkspaceGraphManager_1 = require("../services/WorkspaceGraphManager");
async function runValidators(validators, input, context, options = {}) {
    const { maxConcurrency = 5, timeout = 0, priorityMode = false, layeredMode = false, chunkedMode = false, onProgress, userPlan = types_1.UserPlan.FREE } = options;
    // Parse timeout from environment with simple validation
    const envTimeoutRaw = process.env.VALIDATOR_TIMEOUT_MS;
    const envTimeoutMs = envTimeoutRaw ? Number(envTimeoutRaw) : NaN;
    const effectiveTimeout = !Number.isNaN(envTimeoutMs) && envTimeoutMs > 0 ? envTimeoutMs : timeout;
    const timeoutsEnabled = effectiveTimeout > 0;
    logger_1.logger.info('Runner timeout config', { timeoutMs: effectiveTimeout, timeoutsEnabled, layeredMode, chunkedMode });
    const results = [];
    // DISABLED: ProgressiveValidator blocked parallel AI validator execution
    // Consensus requires ALL AI validators to run simultaneously
    // Use standard mode or layeredMode instead for proper parallel execution
    logger_1.logger.info('Chunked mode disabled - using standard parallel validation', { chunkedMode: false });
    // If layered mode is enabled, use 3-layer optimization
    if (layeredMode) {
        logger_1.logger.info('Using 3-layer token-optimized validation mode');
        return runLayeredValidation(validators, input, context, options);
    }
    else {
        logger_1.logger.info('Using standard validation mode');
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
    const hasCriticalIssues = localResults.some(r => r.issues.some((i) => i.severity === 'critical'));
    // Run remote validators
    const remoteResults = await runBatch(remoteValidators, input, context, {
        maxConcurrency: Math.min(maxConcurrency, 3), // Limit concurrent remote calls
        timeout: effectiveTimeout
    });
    results.push(...remoteResults);
    return results;
}
async function runBatch(validators, input, context, options) {
    const results = [];
    const queue = [...validators];
    let activeCount = 0;
    let resolveNext = null;
    async function runValidator(validator) {
        activeCount++;
        try {
            const result = await runSingleValidator(validator, input, context, options.timeout);
            results.push(result);
        }
        catch (error) {
            logger_1.logger.error(`Validator ${validator.manifest.name} failed:`, error);
            const failedResult = {
                issues: [],
                metadata: {
                    validatorVersion: validator.manifest.version,
                    executionTime: 0,
                    error: error instanceof Error ? error.message : 'Unknown error'
                }
            };
            failedResult.metadata.validatorId = validator.manifest?.id;
            failedResult.metadata.validatorName = validator.manifest.name;
            results.push(failedResult);
        }
        finally {
            activeCount--;
            // Wake up waiting loop if anyone is waiting
            if (resolveNext) {
                resolveNext();
                resolveNext = null;
            }
        }
    }
    // Start initial batch up to concurrency limit
    while (activeCount < options.maxConcurrency && queue.length > 0) {
        const validator = queue.shift();
        // Fire and forget - completion handled via activeCount
        void runValidator(validator);
    }
    // Wait for validators to complete and start new ones
    while (queue.length > 0 || activeCount > 0) {
        if (queue.length === 0 || activeCount >= options.maxConcurrency) {
            // Wait for at least one to complete
            await new Promise(resolve => {
                resolveNext = resolve;
            });
        }
        // Start new validators up to concurrency limit
        while (activeCount < options.maxConcurrency && queue.length > 0) {
            const validator = queue.shift();
            void runValidator(validator);
        }
    }
    return results;
}
async function runSingleValidator(validator, input, context, timeout) {
    const startTime = Date.now();
    const validatorId = validator.manifest?.id;
    logger_1.logger.info('Validator start', {
        validator: validator.manifest.name,
        id: validatorId,
        requiresNetwork: validator.manifest.capabilities?.requiresNetwork
    });
    // Create abort controller for timeout
    const abortController = new AbortController();
    let timeoutId;
    try {
        // Add abort signal to context
        const contextWithSignal = {
            ...context,
            signal: abortController.signal
        };
        const timeoutsEnabled = timeout > 0;
        if (!timeoutsEnabled) {
            logger_1.logger.info('Validator timeout disabled', { validator: validator.manifest.name, id: validatorId });
        }
        const timeoutPromise = timeoutsEnabled
            ? new Promise((_, reject) => {
                timeoutId = setTimeout(() => {
                    abortController.abort();
                    const err = new Error(`Validator timed out after ${timeout}ms`);
                    err.code = 'VALIDATOR_TIMEOUT';
                    reject(err);
                }, timeout);
            })
            : undefined;
        const validatePromise = validator.validate(input, contextWithSignal);
        // Run validator (optional hard timeout)
        const result = (await (timeoutsEnabled
            ? Promise.race([validatePromise, timeoutPromise])
            : validatePromise));
        // Add execution time + identify which validator produced this result.
        // (Result metadata type is intentionally narrow; attach extra fields via `any`.)
        const existingMetadata = (result.metadata ?? {});
        result.metadata = {
            ...existingMetadata,
            validatorId,
            validatorName: validator.manifest.name,
            validatorVersion: validator.manifest.version,
            executionTime: Date.now() - startTime
        };
        const metadata = result.metadata || {};
        logger_1.logger.info('Validator complete', {
            validator: validator.manifest.name,
            id: validatorId,
            issues: result.issues?.length ?? 0,
            ms: metadata.executionTime,
            tokensUsed: metadata?.tokensUsed
        });
        return result;
    }
    catch (error) {
        const executionTime = Date.now() - startTime;
        logger_1.logger.error('Validator failed', {
            validator: validator.manifest.name,
            id: validatorId,
            ms: executionTime,
            error: error?.message
        });
        const failedResult = {
            issues: [],
            metadata: {
                validatorVersion: validator.manifest.version,
                executionTime,
                error: error?.message ?? 'Unknown validator error'
            }
        };
        failedResult.metadata.validatorId = validatorId;
        failedResult.metadata.validatorName = validator.manifest.name;
        return failedResult;
    }
    finally {
        if (timeoutId)
            clearTimeout(timeoutId);
    }
}
/**
 * Run validators in 3 layers for token/network optimization
 * Layer 1: Local syntax (70% of issues) - FREE
 * Layer 2: Advanced patterns (25% of issues) - FREE
 * Layer 3: AI consensus (5% of issues) - NETWORK
 */
async function runLayeredValidation(validators, input, context, options) {
    logger_1.logger.info('Starting layered validation', { totalValidators: validators.length, userPlan: options.userPlan });
    const results = [];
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
    logger_1.logger.info('Validator distribution', { layer1: localValidators.length, layer2: 0, layer3: aiValidators.length });
    // ===== LAYER 1: Local Validators =====
    logger_1.logger.info('Layer 1: Running local validators');
    const layer1Start = Date.now();
    const layer1Results = await runBatch(localValidators, { ...input, content: currentContent }, context, {
        maxConcurrency: 5,
        timeout: (() => {
            const envTimeoutRaw = process.env.VALIDATOR_TIMEOUT_MS;
            const envTimeoutMs = envTimeoutRaw ? Number(envTimeoutRaw) : NaN;
            return !Number.isNaN(envTimeoutMs) && envTimeoutMs > 0 ? envTimeoutMs : 0;
        })()
    });
    results.push(...layer1Results);
    const layer1IssueCount = layer1Results.reduce((sum, r) => sum + (r.issues?.length || 0), 0);
    stats.layer1Issues = layer1IssueCount;
    logger_1.logger.info(`Layer 1 complete in ${Date.now() - layer1Start}ms, found ${layer1IssueCount} issues`);
    // NOTE: We NO LONGER stop execution based on critical issues
    // All layers should run to catch their specific types of issues
    const hasCriticalIssues = layer1Results.some(r => r.issues.some((i) => i.severity === 'critical'));
    // Log critical issues for awareness but continue with all layers
    if (hasCriticalIssues) {
        logger_1.logger.warn('Critical issues found in Layer 1, continuing to other layers');
    }
    // ===== LAYER 2: Pattern Validators =====
    // Not currently implemented as a separate category in this repo.
    logger_1.logger.info('Layer 2: Skipped - no pattern validator category configured');
    // Layer 3: AI Validators (5% of complex issues - PAID)
    // Run if: 
    // 1. User plan allows it
    // 2. AI validators are available
    // 3. Privacy mode doesn't explicitly block it
    const shouldRunAI = (options.userPlan !== 'free') &&
        (aiValidators.length > 0);
    logger_1.logger.info('Layer 3 AI consensus check', { shouldRunAI, planAllows: options.userPlan !== 'free', validatorsAvailable: aiValidators.length > 0 });
    if (shouldRunAI) {
        logger_1.logger.info('Layer 3: Running AI validators', { models: aiValidators.map(v => v.manifest.name) });
        const layer3Start = Date.now();
        // Get or create workspace graph manager
        const workspaceGraphManager = (0, WorkspaceGraphManager_1.getWorkspaceGraphManager)(context.workspaceRoot || process.cwd());
        // Update workspace graph with current file
        await workspaceGraphManager.updateFile(input.fileName || 'unknown.ts', currentContent);
        // Get affected subgraph (includes cross-file dependencies)
        const affectedSubgraph = workspaceGraphManager.getAffectedSubgraph(input.fileName || 'unknown.ts');
        // Use pre-built workspace graph summary from context if available (multi-file mode)
        // Otherwise get from manager (single-file mode)
        const workspaceGraphSummary = context.workspaceGraphSummary || workspaceGraphManager.getGraphSummary();
        if (context.workspaceGraphSummary) {
            logger_1.logger.info('Using pre-built workspace graph from multi-file context', {
                totalFiles: workspaceGraphSummary.totalFiles,
                totalNodes: workspaceGraphSummary.totalNodes,
                totalEdges: workspaceGraphSummary.totalEdges
            });
        }
        // Create a new instance per request to avoid state pollution
        const normalizationService = new reasoner_1.NormalizationService();
        const programGraph = await normalizationService.buildProgramGraphFromContent(currentContent, input.fileName, input.language);
        const layer1AllIssues = layer1Results.flatMap(r => r?.issues ?? []);
        const programGraphSummary = normalizationService.buildProgramGraphSummary(programGraph);
        // DEBUG: Log if file graph is empty
        if (!programGraphSummary || programGraphSummary.nodeCount === 0) {
            logger_1.logger.info('File graph is empty - debugging', {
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
        logger_1.logger.info('Slice Analysis (with Workspace Graph)', {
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
            const isSemantic = slice.semantics !== undefined;
            if (isSemantic) {
                // Semantic slice logging
                logger_1.logger.info(`Slice ${index + 1}/${programGraphSlices.length}`, {
                    type: 'semantic',
                    function: slice.function,
                    lines: slice.lines,
                    lineCount: slice.lineCount,
                    complexity: slice.complexity,
                    exported: slice.exported,
                    isAsync: slice.isAsync,
                    calls: (slice.semantics?.calls || []).length,
                    hasAsync: slice.semantics?.hasAsync,
                    snippetPreview: slice.codeSnippet?.substring(0, 60) + '...'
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
        logger_1.logger.info('=== AI CONTEXT BEING SENT ===', {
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
                sliceCount: Array.isArray(aiContext.programGraphSlices) ? aiContext.programGraphSlices.length : 0,
                edgeKinds: summary?.edgeKinds ?? []
            };
            console.log('[DEBUG_PROGRAM_GRAPH] AI context snapshot (Layer 3)', snapshot);
        }
        // Run AI validators in parallel for collaborative analysis
        const aiResults = await runBatch(aiValidators, { ...input, content: currentContent }, aiContext, {
            maxConcurrency: 3, // Run up to 3 AI models in parallel
            timeout: 0
        });
        // Log each AI validator result individually for transparency
        aiResults.forEach((result, index) => {
            const md = result.metadata || {};
            const validatorName = aiValidators[index]?.manifest?.name || `AI-${index}`;
            const validatorId = md.validatorId || md.model || 'unknown';
            const tokensUsed = md.tokensUsed || 0;
            const status = md.skipped ? 'skipped' : (md.error ? 'failed' : 'succeeded');
            const issueCount = result.issues?.length || 0;
            const error = md.error || null;
            logger_1.logger.info(`AI Validator Result: ${validatorName}`, {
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
        stats.totalTokensUsed = aiResults.reduce((sum, r) => sum + (Number(r.metadata?.tokensUsed) || 0), 0);
        logger_1.logger.info(`Layer 3 complete in ${Date.now() - layer3Start}ms, found ${stats.layer3Issues} issues`, {
            tokensUsed: stats.totalTokensUsed
        });
    }
    else {
        logger_1.logger.info('Layer 3: Skipped - conditions not met');
    }
    logger_1.logger.info(`Layered validation complete: L1=${stats.layer1Issues}, L2=${stats.layer2Issues}, L3=${stats.layer3Issues}, TokensUsed=${stats.totalTokensUsed}`);
    // Mark validation as complete with layer information
    results.forEach(result => {
        if (!result.metadata) {
            result.metadata = {
                executionTime: Date.now() - layer1Start
            };
        }
        result.metadata.validationComplete = true;
        result.metadata.layersCompleted = 'layer1,layer2,layer3';
    });
    return results;
}
//# sourceMappingURL=runner.js.map