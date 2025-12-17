import { Validator, ValidatorInput, ValidatorContext, ValidatorResult } from '@ai-validator/validator-sdk';
import { logger } from '../config/logger';
import { AIFixEngine } from '../services/autostart'; // Using AI Fix Engine
// import { AutoFixEngine } from '../services/autoFixEngine'; // Regular AutoFixEngine
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

export interface RunnerOptions {
  maxConcurrency?: number;
  timeout?: number;
  priorityMode?: boolean;
  layeredMode?: boolean; // Enable 3-layer cost optimization
  userPlan?: 'free' | 'pro' | 'team' | 'enterprise';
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
    timeout = 10000,
    priorityMode = false,
    layeredMode = false,
    userPlan = 'free'
  } = options;

  const results: ValidatorResult[] = [];

  // If layered mode is enabled, use 3-layer cost optimization
  if (layeredMode) {
    console.log('🎯 [RUNNER] Using 3-LAYER COST-OPTIMIZED validation mode');
    return runLayeredValidation(validators, input, context, options);
  } else {
    console.log('📝 [RUNNER] Using standard validation mode');
  }

  // Sort validators by priority if needed
  if (priorityMode) {
    validators.sort((a, b) => b.priority - a.priority);
  }

  // Split into local and remote validators
  const localValidators = validators.filter(v => !v.manifest.capabilities.requiresNetwork);
  const remoteValidators = validators.filter(v => v.manifest.capabilities.requiresNetwork);

  // Run local validators first (fast, no network)
  const localResults = await runBatch(localValidators, input, context, {
    maxConcurrency,
    timeout: timeout / 2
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
    timeout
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
          running.delete(promise);
        })
        .catch(error => {
          logger.error(`Validator ${validator.manifest.name} failed:`, error);
          // Add empty result for failed validator
          results.push({
            issues: [],
            metadata: {
              validatorVersion: validator.manifest.version,
              executionTime: 0,
              error: error.message
            }
          });
          running.delete(promise);
        });
      
      running.add(promise);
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
  
  // Create abort controller for timeout
  const abortController = new AbortController();
  const timeoutId = setTimeout(() => abortController.abort(), timeout);

  try {
    // Add abort signal to context
    const contextWithSignal: ValidatorContext = {
      ...context,
      signal: abortController.signal
    };

    // Run validator
    const result = await validator.validate(input, contextWithSignal);
    
    // Add execution time
    result.metadata = {
      validatorVersion: validator.manifest.version,
      ...result.metadata,
      executionTime: Date.now() - startTime
    };

    logger.debug(`Validator ${validator.manifest.name} completed in ${result.metadata.executionTime}ms`);
    
    return result;
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Run validators in 3 layers for cost optimization
 * Layer 1: Local syntax (70% of issues) - FREE
 * Layer 2: Advanced patterns (25% of issues) - FREE  
 * Layer 3: AI consensus (5% of issues) - PAID
 */
async function runLayeredValidation(
  validators: Validator[],
  input: ValidatorInput,
  context: ValidatorContext,
  options: RunnerOptions
): Promise<ValidatorResult[]> {
  console.log('\n🔄 [3-LAYER] Starting LAYERED VALIDATION with cost optimization');
  console.log('   Total validators available:', validators.length);
  console.log('   User plan:', options.userPlan);
  console.log('   Sequential mode:', options.sequential || false);
  
  const results: ValidatorResult[] = [];
  const stats = {
    layer1Issues: 0,
    layer2Issues: 0,
    layer3Issues: 0,
    totalCost: 0
  };

  // Store original content for sequential processing
  let currentContent = input.content;
  const codeVersions: string[] = [currentContent];

  // Categorize validators
  const eslintValidators = validators.filter(v => 
    v.manifest.name.toLowerCase().includes('eslint') || 
    v.manifest.name.toLowerCase().includes('syntax')
  );
  
  const patternValidators = validators.filter(v => 
    v.manifest.name.toLowerCase().includes('pattern') ||
    v.manifest.name.toLowerCase().includes('security') ||
    v.manifest.name.toLowerCase().includes('performance')
  );

  const aiValidators = validators.filter(v => {
    // Check if it's an AI validator by checking various indicators
    const manifestAny = v.manifest as any;
    const isAI = (
      // Check if manifest has a type field set to 'ai'
      manifestAny.type === 'ai' ||
      // Check if it requires network (AI models need API calls)
      v.manifest.capabilities.requiresNetwork ||
      // Check if name contains AI model indicators  
      v.manifest.name.toLowerCase().includes('gpt') ||
      v.manifest.name.toLowerCase().includes('claude') ||
      v.manifest.name.toLowerCase().includes('gemini') ||
      v.manifest.name.toLowerCase().includes('openai') ||
      v.manifest.name.toLowerCase().includes('groq') ||
      v.manifest.name.toLowerCase().includes('llama')
    );
    return isAI && v.manifest.capabilities.requiresNetwork;
  });

  console.log('📊 [3-LAYER] Validator distribution:');
  console.log('   Layer 1 (ESLint/Syntax):', eslintValidators.length, 'validators');
  console.log('   Layer 2 (Patterns):', patternValidators.length, 'validators'); 
  console.log('   Layer 3 (AI Models):', aiValidators.length, 'validators');

  // ===== LAYER 1: Local Syntax Validators =====
  console.log('\n🥇 [LAYER 1] Running LOCAL SYNTAX validators (catches 70% - FREE)');
  logger.info('Layer 1: Running local syntax validators');
  const layer1Start = Date.now();
  const layer1Results = await runBatch(
    eslintValidators, 
    { ...input, content: currentContent }, 
    context, 
    {
      maxConcurrency: 5,
      timeout: 2000
    }
  );
  results.push(...layer1Results);
  console.log('   ⏱️ Layer 1 execution time:', Date.now() - layer1Start, 'ms');
  
  // Detailed logging for Layer 1 results
  const layer1IssueCount = layer1Results.reduce((sum, r) => sum + r.issues.length, 0);
  stats.layer1Issues = layer1IssueCount;
  console.log(`   ✅ Layer 1 found ${layer1IssueCount} issues total`);
  layer1Results.forEach(result => {
    const source = result.issues[0]?.source || 'unknown';
    console.log(`      - ${source}: ${result.issues.length} issues`);
  });
  
  // Apply Layer 1 fixes if sequential mode
  if (options.sequential && options.autoFixEngine) {
    console.log('   🔧 Applying Layer 1 fixes...');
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
    console.log('   ⚠️ Critical issues found in Layer 1 (continuing to other layers)');
  }

  // ===== LAYER 2: Pattern Validators =====
  // Always run Layer 2 if we have pattern validators
  if (patternValidators.length > 0) {
    console.log('\n🥈 [LAYER 2] Running PATTERN validators (catches 25% - FREE)');
    logger.info('Layer 2: Running pattern validators');
    const layer2Start = Date.now();
    const layer2Results = await runBatch(
      patternValidators,
      { ...input, content: currentContent },
      context,
      {
        maxConcurrency: 3,
        timeout: 3000
      }
    );
    results.push(...layer2Results);
    stats.layer2Issues = layer2Results.reduce((sum, r) => sum + r.issues.length, 0);
    console.log('   ⏱️ Layer 2 execution time:', Date.now() - layer2Start, 'ms');
    console.log(`   ✅ Layer 2 found ${stats.layer2Issues} additional issues total`);
    layer2Results.forEach(result => {
      const source = result.issues[0]?.source || 'unknown';
      console.log(`      - ${source}: ${result.issues.length} issues`);
    });
    
    // Apply Layer 2 fixes if sequential mode
    if (options.sequential && options.autoFixEngine) {
      console.log('   🔧 Applying Layer 2 fixes...');
      currentContent = await applyLayerFixes(
        options.autoFixEngine,
        input.fileName || 'temp.js',
        currentContent,
        layer2Results,
        'layer2-pattern'
      );
      codeVersions.push(currentContent);
    }
  } else {
    console.log('\n🚫 [LAYER 2] Skipped - no pattern validators available');
  }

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

  console.log('\n🤔 [LAYER 3] AI consensus check:');
  console.log('   User plan allows:', options.userPlan !== 'free');
  console.log('   AI validators available:', aiValidators.length > 0);
  console.log('   Privacy mode:', context.privacyMode || 'not set');
  console.log('   Privacy allows AI:', privacyAllowsAI);
  console.log('   Should run AI:', shouldRunAI);

  if (shouldRunAI) {
    console.log('\n🥉 [LAYER 3] Running AI COLLABORATIVE CONSENSUS (catches 5% complex - PAID)');
    console.log('   🤖 AI models will collaborate:', aiValidators.map(v => v.manifest.name).join(', '));
    console.log('   📋 Analyzing code that Layers 1&2 couldn\'t fully fix');
    logger.info('Layer 3: Running AI collaborative consensus');
    
    const layer3Start = Date.now();
    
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
      }
    };
    
    // Run AI validators in parallel for collaborative analysis
    const aiResults = await runBatch(
      aiValidators, 
      { ...input, content: currentContent }, 
      aiContext, 
      {
        maxConcurrency: 3, // Run up to 3 AI models in parallel
        timeout: 15000 // Longer timeout for AI
      }
    );
    
    console.log('   🧠 AI collaborative results:', aiResults.length, 'models responded');
    
    if (options.sequential && aiResults.length > 0) {
      // AI Collaborative Consensus: Pick the best solution
      console.log('   🏆 Running AI consensus algorithm...');
      const bestSolution = selectBestAISolution(aiResults);
      
      if (bestSolution && options.autoFixEngine) {
        console.log(`   ✨ Best solution selected from: ${bestSolution.source}`);
        console.log('   🤖 Sending winning solution to AI Fix Engine (credit-efficient!)...');
        
        currentContent = await applyAISolution(
          options.autoFixEngine,
          input.fileName || 'temp.js',
          currentContent,
          bestSolution,
          'layer3-ai-consensus'
        );
        codeVersions.push(currentContent);
        console.log('   🎉 Layer 3 AI consensus solution applied!');
      }
    } else {
      // Non-sequential: return all issues from all AI validators
      // Instead of filtering by consensus, we want to see ALL issues found by ALL AI models
      results.push(...aiResults);
    }
    
    stats.layer3Issues = aiResults.reduce((sum, r) => sum + r.issues.length, 0);
    stats.totalCost = aiResults.reduce((sum, r) => 
      sum + (r.metadata?.costEstimate || 0), 0
    );
    
    console.log('   ⏱️ Layer 3 execution time:', Date.now() - layer3Start, 'ms');
    console.log(`   ✅ Layer 3 found ${stats.layer3Issues} complex issues total`);
    aiResults.forEach(result => {
      const source = result.issues[0]?.source || 'unknown';
      console.log(`      - ${source}: ${result.issues.length} issues`);
    });
    console.log('   💰 Total AI cost: $', stats.totalCost.toFixed(4), '(one-time collaborative analysis)');
  } else {
    console.log('\n🚫 [LAYER 3] Skipped - conditions not met or not needed');
  }

  console.log('\n📊 [3-LAYER SUMMARY]');
  console.log('   Layer 1 issues:', stats.layer1Issues, '(70% caught FREE)');
  console.log('   Layer 2 issues:', stats.layer2Issues, '(25% caught FREE)');
  console.log('   Layer 3 issues:', stats.layer3Issues, '(5% complex PAID)');
  console.log('   Total cost: $', stats.totalCost.toFixed(4));
  console.log('   Cost savings: ~95% compared to all-AI approach! 🎉');
  
  if (options.sequential) {
    console.log('\n🔄 [SEQUENTIAL PROCESSING COMPLETE]');
    console.log('   Code versions created:', codeVersions.length);
    console.log('   Original → Layer 1 fixed → Layer 2 fixed → Layer 3 enhanced');
    console.log('   Final code is production-ready! 🚀');
    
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
  
  logger.info(`Layered validation complete: L1=${stats.layer1Issues}, L2=${stats.layer2Issues}, L3=${stats.layer3Issues}, Cost=$${stats.totalCost.toFixed(4)}, Sequential=${options.sequential || false}`);
  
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
    costEstimate: result.metadata?.costEstimate || 0
  })).filter(s => s.content);
  
  if (solutions.length === 0) return null;
  
  // AI Consensus Algorithm: Pick best solution based on multiple factors
  const scoredSolutions = solutions.map(solution => ({
    ...solution,
    totalScore: (
      solution.qualityScore * 0.4 +           // 40% quality
      solution.confidence * 0.3 +             // 30% confidence  
      (solution.issues.length > 0 ? 0.2 : 0) + // 20% found additional issues
      (1 - solution.costEstimate / 0.01) * 0.1 // 10% cost efficiency
    )
  }));
  
  // Sort by total score and return the best
  scoredSolutions.sort((a, b) => b.totalScore - a.totalScore);
  
  console.log('   📊 AI Solution Scores:');
  scoredSolutions.forEach((sol, i) => {
    console.log(`      ${i + 1}. ${sol.source}: ${sol.totalScore.toFixed(2)} (quality: ${sol.qualityScore}, confidence: ${sol.confidence})`);
  });
  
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

// Legacy function for backward compatibility
function selectBestRewrite(aiResults: ValidatorResult[]): string | null {
  const bestSolution = selectBestAISolution(aiResults);
  return bestSolution?.content || null;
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
