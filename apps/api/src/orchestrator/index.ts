import { 
  ValidationResult, 
  ValidatorType,
  Issue,
  ValidationSummary,
  ValidationStats,
  UserPlan
} from '@ai-validator/shared/types';
import {
  hashContent,
  generateCacheKey,
  redactSensitiveData,
  calculateConfidence,
  sortIssues,
  filterIssuesByPriority
} from '@ai-validator/shared/utils';
import { PluginRegistry } from '@ai-validator/validator-sdk';
import { getValidatorRegistry } from '../validators';
import { validatorManager } from '../validators/manager';
import { getRedisClient } from '../config/redis';
import { config } from '../config';
import { logger } from '../config/logger';
import { Validation } from '../models/Validation';
import { ValidationResult as ValidationResultModel } from '../models/ValidationResult';
import { mergeResults } from './merger';
import { runValidators } from './runner';
import { FileWatcherService } from '../services/fileWatcher';
// Using AI Fix Engine for intelligent AI-powered fixes
import { AIFixEngine } from '../services/autostart'; // AI Fix Engine
import { NormalizationService, AIReasoningService, CuratedAction } from '../reasoner';
import { EventEmitter } from 'events';
import * as path from 'path';

export interface OrchestrationOptions {
  content: string;
  fileName?: string;
  fileType?: string;
  language?: string;
  validatorType?: ValidatorType;
  userId: string;
  userPlan: UserPlan;
  mode: 'sync' | 'async' | 'auto-fix';
  preferences?: any;
  selectionRanges?: Array<{ start: number; end: number }>;
  source?: 'manual' | 'auto' | 'ai-generated' | 'human';
  aiTool?: 'windsurf' | 'cursor' | 'copilot' | 'other';
  autoFix?: boolean;
  sequential?: boolean; // Enable sequential Layer 1→Fix→Layer 2→Fix→Layer 3
}

export interface AutoFixOrchestrator extends EventEmitter {
  fileWatcher?: FileWatcherService;
  autoFixEngine: AIFixEngine; // Using AI Fix Engine
  normalizationService: NormalizationService;
  aiReasoningService: AIReasoningService;
  isAutoMode: boolean;
}

const registry = getValidatorRegistry();

// Global auto-fix orchestrator instance
class EnhancedOrchestrator extends EventEmitter implements AutoFixOrchestrator {
  public fileWatcher?: FileWatcherService;
  public autoFixEngine: AIFixEngine; // Using AI Fix Engine
  public normalizationService: NormalizationService;
  public aiReasoningService: AIReasoningService;
  public isAutoMode: boolean = false;
  private rateLimits = {
    free: { rpm: 10, burst: 20 },
    pro: { rpm: 60, burst: 120 },
    team: { rpm: 120, burst: 240 },
    enterprise: { rpm: 500, burst: 1000 }
  };
  private requestCounts: Map<string, number> = new Map();

  constructor() {
    super();
    logger.info('Initializing Enhanced Orchestrator with AI Fix Engine');
    this.autoFixEngine = new AIFixEngine({
      provider: 'groq',
      model: 'llama-3.3-70b-versatile',
      maxTokens: 4000,
      temperature: 0.3
    });
    this.normalizationService = new NormalizationService();
    this.aiReasoningService = new AIReasoningService();
    this.setupEventHandlers();
    logger.info('Enhanced Orchestrator initialization complete');
  }

  async initializeAutoMode(watchPaths: string[]): Promise<void> {
    logger.info('Initializing auto-fix mode', { watchPaths });
    
    if (this.isAutoMode) {
      logger.warn('Already in auto mode, skipping initialization');
      return;
    }

    logger.info('Creating file watcher...');
    this.fileWatcher = new FileWatcherService();
    
    await this.fileWatcher.start({
      paths: watchPaths,
      ignored: ['**/node_modules/**', '**/.git/**', '**/dist/**']
    });

    // Handle AI-generated code changes
    this.fileWatcher.on('ai:change', async (change: any) => {
      logger.info(`AI change detected in ${change.file} by ${change.aiTool}`);
      await this.handleAutoValidation(change);
    });

    // Handle human code changes  
    this.fileWatcher.on('human:change', async (change: any) => {
      logger.info(`Human change detected in ${change.file}`);
      await this.handleAutoValidation(change, 'human');
    });

    logger.info('Starting file watcher and enabling auto-fix mode...');
    await this.fileWatcher.start();
    this.autoFixEngine.setMode('auto');
    this.isAutoMode = true;

    this.emit('autoMode:enabled');
    logger.info('Auto-fix mode enabled with file watching');
  }

  async disableAutoMode(): Promise<void> {
    if (!this.isAutoMode) return;

    if (this.fileWatcher) {
      await this.fileWatcher.stop();
      this.fileWatcher = undefined;
    }

    this.autoFixEngine.setMode('manual');
    this.isAutoMode = false;

    this.emit('autoMode:disabled');
    logger.info('Auto-fix mode disabled');
  }

  private async handleAutoValidation(change: any, source: string = 'ai-generated'): Promise<void> {
    logger.info('Starting auto-validation...');
    logger.info('   Source:', source);
    logger.info('   File:', change.file);
    
    try {
      const options: OrchestrationOptions = {
        content: change.content || '',
        fileName: change.file,
        language: this.detectLanguage(change.file),
        userId: 'auto-system', // System user for auto-validation
        userPlan: 'pro' as UserPlan, // Use pro plan for auto-validation
        mode: 'auto-fix',
        source: source as any,
        aiTool: change.aiTool,
        autoFix: true,
        preferences: {
          maxIssues: 50,
          privacyMode: 'local-first' // Prefer local validation for auto-mode
        }
      };

      logger.info('Validation options:', {
        language: options.language,
        mode: options.mode,
        source: options.source,
        autoFix: options.autoFix
      });

      const result = await orchestrateValidation(options);
      
      logger.info('Validation complete:', {
        totalIssues: result.issues.length,
        issuesBySeverity: result.summary?.countsBySeverity,
        executionTime: result.stats?.latencyMs,
        tokensUsed: result.stats?.totalTokensUsed ?? result.stats?.tokensUsed
      });
      
      // Auto-apply fixes if issues found
      if (result.issues.length > 0 && options.autoFix) {
        const fixableIssues = result.issues.filter(i => i.suggestedFix);
        logger.info('Queueing fixes:', {
          fixableIssues: fixableIssues.length,
          totalIssues: result.issues.length
        });
        
        const priority = source === 'ai-generated' ? 8 : 5;
        this.autoFixEngine.queueFixes(change.file, result.issues, priority, source as any);
        logger.info(`Queued ${fixableIssues.length} fixes for ${change.file}`);
      } else {
        logger.info('No issues found or no auto-fix needed');
      }

      this.emit('autoValidation:complete', {
        file: change.file,
        issues: result.issues.length,
        source,
        autoFixed: result.issues.filter(i => i.suggestedFix).length
      });

    } catch (error) {
      logger.error('Error during validation:', error);
      logger.error(`Auto-validation failed for ${change.file}:`, error);
      this.emit('autoValidation:error', { file: change.file, error });
    }
  }

  private detectLanguage(fileName: string): string {
    const ext = fileName.split('.').pop()?.toLowerCase();
    const langMap: Record<string, string> = {
      'js': 'javascript',
      'jsx': 'javascript', 
      'ts': 'typescript',
      'tsx': 'typescript',
      'py': 'python',
      'java': 'java',
      'go': 'go',
      'rs': 'rust',
      'cpp': 'cpp',
      'c': 'c'
    };
    return langMap[ext || ''] || 'javascript';
  }

  private setupEventHandlers(): void {
    this.autoFixEngine.on('fixesApplied', (data) => {
      logger.info(`Auto-fixes applied to ${data.file}: ${data.count} issues fixed`);
      this.emit('autoFix:applied', data);
    });

    this.autoFixEngine.on('fixSkipped', (data) => {
      logger.warn(`Auto-fix skipped for ${data.file}: ${data.reason}`);
      this.emit('autoFix:skipped', data);
    });

    this.autoFixEngine.on('error', (error) => {
      logger.error('Auto-fix engine error:', error);
      this.emit('autoFix:error', error);
    });
  }

  checkRateLimit(userPlan: UserPlan): boolean {
    const limit = this.rateLimits[userPlan].rpm;
    const now = Date.now();
    const minute = Math.floor(now / 60000);
    const key = `${userPlan}-${minute}`;
    
    const count = this.requestCounts.get(key) || 0;
    if (count >= limit) {
      return false;
    }

    this.requestCounts.set(key, count + 1);
    
    // Clean old entries
    for (const [k, _] of this.requestCounts) {
      const keyMinute = parseInt(k.split('-')[1]);
      if (minute - keyMinute > 2) {
        this.requestCounts.delete(k);
      }
    }

    return true;
  }

  getStats(): any {
    return {
      autoMode: this.isAutoMode,
      queueStatus: this.autoFixEngine.getQueueStatus(),
      fixStats: this.autoFixEngine.getStatistics(),
      watcherStats: this.fileWatcher?.getStatus()
    };
  }
}

// Global instance
export const enhancedOrchestrator = new EnhancedOrchestrator();

// Export for use in API routes
export { enhancedOrchestrator as autoFixOrchestrator };

export async function orchestrateValidation(
  options: OrchestrationOptions
): Promise<ValidationResult> {
  logger.info('Starting validation', {
    mode: options.mode || 'sync',
    source: options.source || 'manual',
    autoFix: options.autoFix || false,
    file: options.fileName || 'N/A'
  });
  
  const startTime = Date.now();
  const redis = getRedisClient();
  
  try {
    // 1. Redact sensitive data
    const { content: redactedContent, redactionCount } = redactSensitiveData(
      options.content,
      { redactEmails: false, redactPhones: true }
    );
    
    if (redactionCount > 0) {
      logger.info(`Redacted ${redactionCount} sensitive items from content`);
    }

    // 2. Generate cache key
    const contentHash = hashContent(
      redactedContent,
      options.language,
      '1.0.0', // validator version
      undefined, // rules hash
      options.preferences?.privacyMode
    );
    const cacheKey = generateCacheKey(contentHash);

    // 3. Check cache
    const cached = redis ? await redis.get(cacheKey) : null;
    // Bypass cache if privacyMode is 'local-only' for testing purposes
    if (cached && options.preferences?.privacyMode !== 'local-only') {
      logger.info(`Cache hit for key: ${cacheKey}`);
      
      const cachedResult = JSON.parse(cached) as ValidationResult;
      cachedResult.stats.cacheHit = true;
      cachedResult.stats.latencyMs = Date.now() - startTime;
      
      // Log to database
      await logValidation(options, cachedResult, contentHash, true);
      
      return cachedResult;
    }

    // 4. Determine which validators to run
    const validatorType = options.validatorType || detectValidatorType(options);
    const allInstances = validatorManager.getValidators();
    
    const requestedLanguage = options.language || 'javascript';
    const skipArchitectural = options.preferences?.skipArchitectural !== false; // default true (skip)
    const instancesToRun = allInstances.filter(v => {
      // Skip architectural validators (DependencyCruiser) unless explicitly enabled
      if (skipArchitectural && v.manifest.name?.toLowerCase().includes('dependency')) {
        return false;
      }

      const supportedLanguages = (v.manifest?.capabilities as any)?.supportedLanguages;
      if (supportedLanguages && Array.isArray(supportedLanguages)) {
        if (!supportedLanguages.includes(requestedLanguage)) return false;
      }

      // If the request explicitly specifies fileType, don't run non-matching validators.
      // Most validators don't declare a fileType, so we only restrict when a validator
      // explicitly declares supportedFileTypes.
      const supportedFileTypes = (v.manifest?.capabilities as any)?.supportedFileTypes;
      if (options.fileType && supportedFileTypes && Array.isArray(supportedFileTypes)) {
        return supportedFileTypes.includes(options.fileType);
      }

      return true;
    });

    if (instancesToRun.length === 0) {
      logger.warn(`No validator instances found for type: ${validatorType}, language: ${options.language}`);
    } else {
      logger.info(`Running ${instancesToRun.length} validators for type: ${validatorType}, language: ${options.language}`);
    }

    // 5. Build runner input/context and execute validators
    const runnerInput: any = {
      content: redactedContent,
      fileName: options.fileName,
      language: options.language,
      options: {
        maxIssues: options.preferences?.maxIssues || 200
      }
    };

    const runnerContext: any = {
      userId: options.userId,
      privacyMode: options.preferences?.privacyMode || 'third-party-allowed',
      preferences: options.preferences,
      // Resolve to monorepo root. When running the API from `apps/api`, process.cwd()
      // points at that folder, so `../..` is the repo root.
      workspaceRoot: path.resolve(process.cwd(), '..', '..')
    };

    const validatorResults = await runValidators(instancesToRun as any, runnerInput, runnerContext, {
      priorityMode: true,
      layeredMode: true, // Always enable 3-layer token optimization
      sequential: options.sequential && options.autoFix, // Enable sequential mode
      autoFixEngine: options.sequential ? enhancedOrchestrator.autoFixEngine : undefined,
      userPlan: options.userPlan
    });

    logger.info('Validator run summary', {
      validators: validatorResults.map(r => ({
        id: (r.metadata as any)?.validatorId,
        name: (r.metadata as any)?.validatorName,
        issues: r.issues?.length ?? 0,
        ms: (r.metadata as any)?.executionTime,
        tokensUsed: (r.metadata as any)?.tokensUsed,
        error: (r.metadata as any)?.error
      })),
      totalTokensUsed: calculateTokensUsed(validatorResults)
    });

    // 6. Extract raw unmerged issues (for AI Fix Engine)
    const rawIssues = validatorResults.flatMap(r => r.issues);

    // 8. Normalization and AI Reasoning Layer
    const { normalizedIssues, graph } = await enhancedOrchestrator.normalizationService.normalizeAndBuildGraph(validatorResults);
    const curatedActions = await enhancedOrchestrator.aiReasoningService.reason(normalizedIssues, graph);

    // Filter raw issues based on AI reasoner's decisions
    const issuesToFix = rawIssues.filter(issue => 
      curatedActions.some(action => action.action === 'fix' && action.issueId === issue.id)
    );
    logger.info(`AI Reasoner curated ${issuesToFix.length} issues to be fixed`);
    
    // 7. Merge results (for UI display)
    const mergedIssues = mergeResults(validatorResults);
    const sortedIssues = sortIssues(mergedIssues);
    logger.info(`Merged ${mergedIssues.length} issues for UI display`);
    
    // 8. Calculate confidence
    const confidence = calculateConfidence(mergedIssues);
    
    // 9. Filter by priority if needed
    const maxIssues = options.preferences?.maxIssues || 100;
    const filteredIssues = filterIssuesByPriority(sortedIssues, maxIssues);

    // 9. Generate summary
    const summary = generateSummary(filteredIssues, confidence);

    // 10. Calculate stats
    const stats: ValidationStats = {
      cacheHit: false,
      latencyMs: Date.now() - startTime,
      validatorsRun: instancesToRun.map(v => v.manifest?.name || 'unknown'),
      aiCalls: validatorResults.filter(r => r.metadata?.tokensUsed).length,
      costEstimate: calculateCostEstimate(validatorResults),
      totalTokensUsed: calculateTokensUsed(validatorResults)
    };

    const result: ValidationResult = {
      issues: filteredIssues, // Merged issues for UI display
      rawIssues, // Unmerged issues for AI Fix Engine (CRITICAL!)
      summary,
      stats,
      meta: {
        validatorVersion: '1.0.0',
        rulesHash: 'default'
      },
      validationComplete: true, // All layers have completed at this point
      layersCompleted: 'all' // Could be more specific if layered mode was used
    };

    // 11. Cache result (if not local-only mode and Redis is available)
    if (redis && options.preferences?.privacyMode !== 'local-only') {
      const ttl = getCacheTTL(validatorType);
      await redis.setEx(cacheKey, ttl, JSON.stringify(result));
      logger.info(`Cached result with key: ${cacheKey}, TTL: ${ttl}s`);
    }

    // 12. Log to database
    await logValidation(options, result, contentHash, false);

    // 13. Queue auto-fixes if in auto-fix mode
    if (options.autoFix && issuesToFix.length > 0 && options.fileName) {
      const priority = options.source === 'ai-generated' ? 8 : 5;
      enhancedOrchestrator.autoFixEngine.queueFixes(
        options.fileName,
        issuesToFix, // Use the curated list of issues for fixing
        priority,
        options.source || 'manual'
      );
      logger.info(`Queued ${issuesToFix.length} fixes for ${options.fileName}`);
    }

    return result;
  } catch (error) {
    logger.error('Orchestration error:', error);
    throw error;
  }
}

function detectValidatorType(options: OrchestrationOptions): ValidatorType {
  // Check file extension
  if (options.fileName) {
    const ext = options.fileName.split('.').pop()?.toLowerCase();
    const codeExtensions = ['js', 'ts', 'jsx', 'tsx', 'py', 'java', 'c', 'cpp', 'cs', 'go', 'rb', 'php'];
    const textExtensions = ['md', 'txt', 'rst', 'doc', 'docx'];
    const designExtensions = ['html', 'css', 'scss', 'sass', 'less'];
    
    if (codeExtensions.includes(ext || '')) return ValidatorType.CODE;
    if (textExtensions.includes(ext || '')) return ValidatorType.TEXT;
    if (designExtensions.includes(ext || '')) return ValidatorType.DESIGN;
  }

  // Check content patterns
  const content = options.content.slice(0, 1000); // Check first 1000 chars
  
  if (/^<!DOCTYPE|<html|<head|<body/i.test(content)) return ValidatorType.DESIGN;
  if (/function|class|const|let|var|import|export|def|if|for|while/i.test(content)) return ValidatorType.CODE;
  
  return ValidatorType.TEXT; // Default to text
}

function generateSummary(issues: Issue[], confidence: number): ValidationSummary {
  const countsBySeverity = {
    critical: 0,
    major: 0,
    minor: 0,
    info: 0
  };

  const sources = new Set<string>();
  let securityCount = 0;
  let accessibilityCount = 0;
  let performanceCount = 0;

  for (const issue of issues) {
    countsBySeverity[issue.severity]++;
    sources.add(issue.source);
    
    if (issue.tags?.includes('security')) securityCount++;
    if (issue.tags?.includes('accessibility')) accessibilityCount++;
    if (issue.tags?.includes('performance')) performanceCount++;
  }

  return {
    countsBySeverity,
    topSources: Array.from(sources).slice(0, 3),
    confidenceAvg: confidence,
    securityCount,
    accessibilityCount,
    performanceCount
  };
}

function getCacheTTL(validatorType: ValidatorType): number {
  switch (validatorType) {
    case 'code':
      return config.cache.ttl.security;
    case 'text':
    case 'design':
      return config.cache.ttl.ai;
    default:
      return config.cache.ttl.default;
  }
}

function calculateCostEstimate(results: any[]): number {
  // Backwards-compatible field for billing/analytics.
  // UI/logging should prefer tokensUsed.
  let cost = 0;
  for (const result of results) {
    if (result.metadata?.tokensUsed) {
      cost += (result.metadata.tokensUsed / 1000) * 0.01;
    }
  }
  return cost;
}

function calculateTokensUsed(results: any[]): number {
  let tokens = 0;
  for (const result of results) {
    tokens += Number(result.metadata?.tokensUsed) || 0;
  }
  return tokens;
}

async function logValidation(
  options: OrchestrationOptions,
  result: ValidationResult,
  hash: string,
  cacheHit: boolean
): Promise<void> {
  try {
    const validation = new Validation({
      userId: options.userId,
      fileName: options.fileName,
      fileType: options.fileType,
      language: options.language,
      hash,
      validatorVersion: result.meta?.validatorVersion || '1.0.0',
      rulesHash: result.meta?.rulesHash,
      mode: options.mode,
      status: 'succeeded',
      startedAt: new Date(Date.now() - result.stats.latencyMs),
      completedAt: new Date(),
      latencyMs: result.stats.latencyMs,
      cacheHit,
      costEstimate: result.stats.costEstimate,
      summary: {
        issuesBySeverity: result.summary.countsBySeverity,
        confidenceAvg: result.summary.confidenceAvg,
        sources: result.summary.topSources
      }
    });

    await validation.save();

    // Save individual results (sample for performance)
    if (result.issues.length > 0 && result.issues.length <= 100) {
      const resultDocs = result.issues.map((issue, index) => ({
        validationId: validation.id,
        issueId: issue.id || `${issue.source}-${Date.now()}-${index}-${Math.random().toString(36).substr(2, 9)}`,
        ...issue
      }));
      
      // Use bulk write with upsert to handle duplicates
      try {
        await ValidationResultModel.insertMany(resultDocs, { ordered: false });
      } catch (error: any) {
        // Ignore duplicate key errors
        if (error.code !== 11000) {
          throw error;
        }
      }
    }
  } catch (error) {
    logger.error('Failed to log validation:', error);
    // Don't throw - logging failures shouldn't break validation
  }
}
