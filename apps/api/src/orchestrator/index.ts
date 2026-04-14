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
import { NormalizationService, AIReasoningService, CuratedAction } from '../reasoner';
import { EventEmitter } from 'events';
import * as path from 'path';
import * as fs from 'fs/promises';
import * as crypto from 'crypto';
import { ModelProvider } from '../models/ModelProvider';
import { getWorkspaceGraphManager } from '../services/WorkspaceGraphManager';

export interface OrchestrationOptions {
  content: string;
  fileName?: string;
  fileType?: string;
  language?: string;
  validatorType?: ValidatorType;
  userId: string;
  userPlan: UserPlan;
  mode: 'sync' | 'async';
  preferences?: any;
  skipCache?: boolean;
  validationScope?: 'full_file' | 'selection';
  selectionRanges?: Array<{ start: number; end: number }>;
  selectionLineRange?: { startLine: number; endLine: number };
  source?: 'manual' | 'auto' | 'ai-generated' | 'human';
  aiTool?: 'windsurf' | 'cursor' | 'copilot' | 'other';
  sequential?: boolean;
  chunkedMode?: boolean;
  multiFileMode?: boolean;
  fileList?: Array<{ path: string; name: string; content?: string }>;
}

// FIX: Add missing RunnerContext interface used by validation runner
interface RunnerContext {
  userId: string;
  fileName?: string;
  workspaceRoot: string;
  multiFileMode?: boolean;
  fileList?: Array<{ path: string; name: string; content?: string }>;
  model: string;
  provider: string;
  baseUrl?: string;
  apiKey?: string;
  preferences?: any;
  privacyMode?: 'local-only' | 'third-party-allowed' | 'enterprise';
}

const VILLA_FULL_FILE_MAX_CHARS = 8_000;
const VILLA_MAX_CHUNK_CHARS = 6_000;
const VILLA_TRUTH_PACK_MAX_CHARS = 4_000;

function clampText(s: string, maxChars: number): string {
  if (s.length <= maxChars) return s;
  return s.slice(0, Math.max(0, maxChars - 20)) + '\n/* …truncated… */\n';
}

function extractChunk(content: string, selectionRanges?: Array<{ start: number; end: number }>): { chunk: string; range?: { start: number; end: number } } {
  if (!selectionRanges || selectionRanges.length === 0) {
    return { chunk: clampText(content, VILLA_MAX_CHUNK_CHARS) };
  }
  const first = selectionRanges[0];
  if (!first || typeof first.start !== 'number' || typeof first.end !== 'number' || first.end <= first.start) {
    logger.warn('Invalid selection range - end must be greater than start; using full file', {
      start: (first as any)?.start,
      end: (first as any)?.end
    });
    return { chunk: clampText(content, VILLA_MAX_CHUNK_CHARS) };
  }
  const start = Math.max(0, Math.min(content.length, first.start));
  const end = Math.max(start, Math.min(content.length, first.end));
  const slice = content.slice(start, end);
  return { chunk: clampText(slice, VILLA_MAX_CHUNK_CHARS), range: { start, end } };
}

function parseImports(code: string): string[] {
  const imports = new Set<string>();
  const re = /(?:import\s+(?:[^'";]+\s+from\s+)?|import\s*\()\s*['"]([^'"]+)['"]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code)) !== null) {
    const spec = String(m[1] ?? '').trim();
    if (spec) imports.add(spec);
  }
  const reqRe = /require\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((m = reqRe.exec(code)) !== null) {
    const spec = String(m[1] ?? '').trim();
    if (spec) imports.add(spec);
  }
  return Array.from(imports);
}

function guessExportNames(code: string): string[] {
  const names = new Set<string>();
  const exportFn = /export\s+(?:async\s+)?function\s+([A-Za-z0-9_]+)/g;
  const exportClass = /export\s+class\s+([A-Za-z0-9_]+)/g;
  const exportConst = /export\s+(?:const|let|var)\s+([A-Za-z0-9_]+)/g;
  const exportNamed = /export\s*\{([\s\S]*?)\}\s*(?:from\s*['"][^'"]+['"]\s*)?(?:;|\n|$)/g;
  let m: RegExpExecArray | null;
  for (const re of [exportFn, exportClass, exportConst]) {
    while ((m = re.exec(code)) !== null) {
      const n = String(m[1] ?? '').trim();
      if (n) names.add(n);
    }
  }
  while ((m = exportNamed.exec(code)) !== null) {
    const inner = String(m[1] ?? '');
    for (const part of inner.split(',')) {
      const cleaned = part.trim().split(/\s+as\s+/i)[0]?.trim();
      if (cleaned) names.add(cleaned);
    }
  }
  return Array.from(names).slice(0, 40);
}

async function resolveLocalImport(workspaceRoot: string, fromFile: string | undefined, spec: string): Promise<string | null> {
  if (!spec.startsWith('.') && !spec.startsWith('/')) return null;
  const baseDir = fromFile && path.isAbsolute(fromFile) ? path.dirname(fromFile) : workspaceRoot;
  const candidates = spec.startsWith('/')
    ? [path.resolve(workspaceRoot, `.${spec}`)]
    : [path.resolve(baseDir, spec)];

  const exts = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json'];
  for (const c of candidates) {
    for (const ext of exts) {
      const p = c.endsWith(ext) ? c : `${c}${ext}`;
      try {
        const stat = await fs.stat(p);
        if (stat.isFile()) return p;
      } catch (err: any) {
        if (err && err.code && err.code !== 'ENOENT') {
          logger.warn('resolveLocalImport: failed to stat candidate', {
            candidate: p,
            error: err?.message || String(err)
          });
        }
      }
    }
    // index.*
    for (const ext of ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']) {
      const p = path.join(c, `index${ext}`);
      try {
        const stat = await fs.stat(p);
        if (stat.isFile()) return p;
      } catch (err: any) {
        if (err && err.code && err.code !== 'ENOENT') {
          logger.warn('resolveLocalImport: failed to stat index candidate', {
            candidate: p,
            error: err?.message || String(err)
          });
        }
      }
    }
  }
  return null;
}

async function buildTruthPack(workspaceRoot: string, fileName: string | undefined, content: string): Promise<string> {
  const imports = parseImports(content);
  const items: any[] = [];
  for (const spec of imports.slice(0, 30)) {
    const resolved = await resolveLocalImport(workspaceRoot, fileName, spec);
    let exports: string[] | undefined;
    if (resolved) {
      try {
        const importedCode = await fs.readFile(resolved, 'utf-8');
        exports = guessExportNames(importedCode);
      } catch {
        exports = undefined;
      }
    }
    items.push({ spec, resolved: resolved ? path.relative(workspaceRoot, resolved) : null, exports });
  }

  const truth = {
    workspaceRoot: path.basename(workspaceRoot),
    file: fileName ? (path.isAbsolute(fileName) ? path.relative(workspaceRoot, fileName) : fileName) : undefined,
    imports: items
  };
  return clampText(`VILLA_TRUTH_PACK_JSON:\n${JSON.stringify(truth, null, 2)}\n`, VILLA_TRUTH_PACK_MAX_CHARS);
}

async function buildVillaAiInput(workspaceRoot: string, options: OrchestrationOptions, redactedContent: string): Promise<{ content: string; mode: 'full' | 'chunk' }>{
  // FIXED: Always use partial validation when selectionLineRange is provided
  // This enables true incremental validation - only validate changed lines
  // Validate that only one selection method is used
  if (options.selectionRanges?.length && options.selectionLineRange) {
    logger.warn('Both selectionRanges and selectionLineRange provided - using selectionRanges only');
  }
  const hasLineRange = options.selectionLineRange || options.selectionRanges?.length;
  
  // Convert selectionLineRange to selectionRanges if needed (only if selectionRanges not provided)
  let effectiveSelectionRanges = options.selectionRanges;
  if (!effectiveSelectionRanges?.length && options.selectionLineRange) {
    const lines = redactedContent.split('\n');
    const requestedStartLine = Math.max(1, options.selectionLineRange.startLine);
    const requestedEndLine = Math.max(1, options.selectionLineRange.endLine);
    const startLine = Math.max(0, requestedStartLine - 1); // 0-based
    let endLine = Math.min(lines.length, requestedEndLine);
    if (requestedEndLine === requestedStartLine) {
      endLine = Math.min(lines.length, startLine + 1);
    }
    
    // Calculate character positions from line numbers
    let startChar = 0;
    for (let i = 0; i < startLine; i++) {
      // Only add newline separator if it exists in the original content
      startChar += lines[i].length + (i < lines.length - 1 ? 1 : 0);
    }
    
    let endChar = startChar;
    for (let i = startLine; i < endLine; i++) {
      endChar += lines[i].length + (i < lines.length - 1 ? 1 : 0);
    }

    // Clamp to content bounds (important when selection ends on last line without trailing newline)
    startChar = Math.max(0, Math.min(redactedContent.length, startChar));
    endChar = Math.max(0, Math.min(redactedContent.length, endChar));
    
    // Validate range - start must be before end
    if (startChar >= endChar) {
      logger.warn('Invalid selection range - start >= end, using full file', { startChar, endChar });
      effectiveSelectionRanges = undefined;
    } else {
      effectiveSelectionRanges = [{ start: startChar, end: endChar }];
    }
    
    logger.info('Partial validation: converting line range to char range', {
      lineRange: options.selectionLineRange,
      charRange: { start: startChar, end: endChar },
      linesSelected: endLine - startLine,
      totalLines: lines.length
    });
  }
  
  // If we have a specific range, always use chunk mode (even for small files)
  // This enables incremental validation to save tokens
  if (effectiveSelectionRanges) {
    const truthPack = await buildTruthPack(workspaceRoot, options.fileName, redactedContent);
    const { chunk, range } = extractChunk(redactedContent, effectiveSelectionRanges);
    
    logger.info('Running PARTIAL validation on selected chunk', {
      originalLength: redactedContent.length,
      chunkLength: chunk.length,
      reduction: `${Math.round((1 - chunk.length / redactedContent.length) * 100)}%`,
      charRange: range
    });
    
    const rangeLine = range ? `VILLA_TARGET_RANGE_CHARS: ${range.start}-${range.end}\n` : '';
    return {
      mode: 'chunk',
      content: `${truthPack}\nVILLA_TARGET_MODE: partial\nVILLA_PARTIAL_CONTEXT: Validating only changed lines. Full file cached.\n${rangeLine}\nVILLA_TARGET_CHUNK:\n${chunk}`
    };
  }
  
  // No selection range - use standard full file or chunk based on size
  const isSmall = redactedContent.length <= VILLA_FULL_FILE_MAX_CHARS;
  const truthPack = await buildTruthPack(workspaceRoot, options.fileName, redactedContent);
  
  if (isSmall) {
    return {
      mode: 'full',
      content: `${truthPack}\nVILLA_TARGET_MODE: full-file\n\n${redactedContent}`
    };
  }

  const { chunk, range } = extractChunk(redactedContent, effectiveSelectionRanges);
  const rangeLine = range ? `VILLA_TARGET_RANGE_CHARS: ${range.start}-${range.end}\n` : '';
  return {
    mode: 'chunk',
    content: `${truthPack}\nVILLA_TARGET_MODE: chunk\n${rangeLine}\nVILLA_TARGET_CHUNK:\n${chunk}`
  };
}

// ============================================================================
// FILE SLICING FOR LARGE FILES (>1100 lines)
// ============================================================================

const SLICE_THRESHOLD_LINES = 1100;  // Files above this get sliced
const SLICE_SIZE_LINES = 1050;       // Lines per slice
const SLICE_OVERLAP_LINES = 50;      // Context overlap between slices

interface FileSlice {
  index: number;
  totalSlices: number;
  startLine: number;
  endLine: number;
  content: string;
}

/**
 * Split file into slices of ~1050 lines with overlap
 */
function sliceFileByLines(content: string, fileName?: string): FileSlice[] {
  const lines = content.split('\n');
  const totalLines = lines.length;
  
  // Small files: return single slice
  if (totalLines <= SLICE_THRESHOLD_LINES) {
    return [{
      index: 0,
      totalSlices: 1,
      startLine: 1,
      endLine: totalLines,
      content
    }];
  }

  const effectiveOverlap = SLICE_OVERLAP_LINES >= SLICE_SIZE_LINES ? Math.max(0, SLICE_SIZE_LINES - 1) : SLICE_OVERLAP_LINES;
  if (effectiveOverlap !== SLICE_OVERLAP_LINES) {
    logger.warn('Invalid slice overlap configuration; clamping overlap to avoid infinite loop', {
      fileName,
      SLICE_SIZE_LINES,
      SLICE_OVERLAP_LINES,
      effectiveOverlap
    });
  }
  
  const sliceRanges: Array<{ start0: number; end0: number }> = [];
  let start0 = 0;
  while (start0 < totalLines) {
    const end0 = Math.min(start0 + SLICE_SIZE_LINES, totalLines);
    sliceRanges.push({ start0, end0 });
    if (end0 >= totalLines) break;
    start0 = Math.max(0, end0 - effectiveOverlap);
  }

  const totalSlices = sliceRanges.length;
  const slices: FileSlice[] = [];
  for (let i = 0; i < sliceRanges.length; i++) {
    const r = sliceRanges[i];
    const sliceLines = lines.slice(r.start0, r.end0);
    slices.push({
      index: i,
      totalSlices,
      startLine: r.start0 + 1,
      endLine: r.end0,
      content: sliceLines.join('\n')
    });
  }
  return slices;
}

/**
 * Build slice context header with previous findings
 */
function buildSliceContext(
  slice: FileSlice,
  fileName: string,
  totalLines: number,
  importsContext: string,
  previousFindings: string
): string {
  return [
    `VILLA_CONTEXT_PACK:`,
    `FILE: ${fileName || 'unknown'}`,
    `TOTAL_LINES: ${totalLines}`,
    `SLICE: ${slice.index + 1}/${slice.totalSlices}`,
    `LINE_RANGE: ${slice.startLine}-${slice.endLine}`,
    importsContext ? `IMPORTS: ${importsContext}` : '',
    previousFindings ? `PREVIOUS_FINDINGS: ${previousFindings}` : '',
    `=== SLICE_CONTENT_LINES_${slice.startLine}-${slice.endLine} ===`,
    slice.content
  ].filter(Boolean).join('\n');
}

/**
 * Extract key findings from slice results for context carryover
 */
function extractSliceFindings(results: any[]): string {
  if (!results?.length) return '';
  
  const allIssues = results.flatMap(r => r.issues || []);
  const findings: string[] = [];
  
  const critical = allIssues.filter(i => i.severity === 'critical').length;
  const major = allIssues.filter(i => i.severity === 'major').length;
  
  if (critical > 0) findings.push(`${critical} critical`);
  if (major > 0) findings.push(`${major} major`);
  
  // Extract mentioned symbols
  const symbols = new Set<string>();
  for (const issue of allIssues.slice(0, 20)) {
    const match = issue.message?.match(/(?:function|class|method)\s+['"]?([A-Za-z0-9_]+)/i);
    if (match) symbols.add(match[1]);
  }
  
  if (symbols.size > 0) {
    findings.push(`symbols: ${Array.from(symbols).slice(0, 5).join(', ')}`);
  }
  
  return findings.join('; ') || 'No issues';
}

/**
 * Run validation on slices sequentially with context carryover
 */
async function runSlicedValidation(
  validators: any[],
  content: string,
  options: any,
  context: any,
  fileName?: string
): Promise<any[]> {
  const slices = sliceFileByLines(content, fileName);
  const totalLines = content.split('\n').length;
  
  logger.info(`File sliced into ${slices.length} slices`, {
    totalLines,
    sliceSize: SLICE_SIZE_LINES,
    threshold: SLICE_THRESHOLD_LINES
  });
  
  const allResults: any[] = [];
  let previousFindings = '';
  
  // Extract imports once for all slices
  const imports = parseImports(content).slice(0, 10).join(', ');
  
  for (let i = 0; i < slices.length; i++) {
    const slice = slices[i];
    
    logger.info(`Processing slice ${i + 1}/${slices.length}`, {
      lines: `${slice.startLine}-${slice.endLine}`
    });
    
    try {
      const sliceInput = buildSliceContext(slice, fileName || 'unknown', totalLines, imports, previousFindings);
      
      const runnerInput = {
        content: sliceInput,
        fileName: options.fileName,
        language: options.language,
        options: {
          maxIssues: Math.ceil((options.preferences?.maxIssues || 200) / slices.length)
        }
      };
      
      // Run validators on this slice
      const sliceResults = await runValidators(validators, runnerInput, context, {
        priorityMode: true,
        layeredMode: false,
        chunkedMode: false,
        sequential: false,
        userPlan: context.userPlan
      });
      
      // Adjust line numbers and tag with slice info
      for (const result of sliceResults) {
        for (const issue of result.issues || []) {
          if (!issue.metadata) issue.metadata = {};
          issue.metadata.sliceIndex = i;
          issue.metadata.sliceRange = `${slice.startLine}-${slice.endLine}`;
          
          // Make line numbers absolute
          if (issue.range?.start?.line !== undefined) {
            issue.range.start.line += slice.startLine - 1;
          }
          if (issue.range?.end?.line !== undefined) {
            issue.range.end.line += slice.startLine - 1;
          }
        }
      }
      
      allResults.push(...sliceResults);
      
      // Update findings for next slice context
      previousFindings = extractSliceFindings(sliceResults);
      
      logger.info(`Slice ${i + 1} complete`, {
        issues: sliceResults.reduce((sum, r) => sum + (r.issues?.length || 0), 0)
      });
    } catch (sliceError) {
      // Log slice failure but continue with other slices
      logger.error(`Slice ${i + 1}/${slices.length} failed for ${fileName || 'unknown'}`, {
        error: sliceError instanceof Error ? sliceError.message : String(sliceError),
        lines: `${slice.startLine}-${slice.endLine}`
      });
      
      // Add error result for this slice so it's tracked
      allResults.push({
        issues: [{
          id: `slice-error-${i}-${Date.now()}`,
          severity: 'info',
          message: `Validation failed for lines ${slice.startLine}-${slice.endLine}: ${sliceError instanceof Error ? sliceError.message : String(sliceError)}`,
          source: 'slicer',
          ruleId: 'slice-validation-failed',
          range: {
            start: { line: slice.startLine - 1, character: 0 },
            end: { line: slice.endLine - 1, character: 0 }
          },
          metadata: {
            sliceIndex: i,
            sliceRange: `${slice.startLine}-${slice.endLine}`,
            isSliceError: true,
            error: sliceError instanceof Error ? sliceError.message : String(sliceError)
          }
        }],
        metadata: {
          validatorId: 'slicer',
          validatorName: 'FileSlicer',
          error: true,
          sliceIndex: i
        }
      });
      
      // Continue with next slice instead of failing entirely
      continue;
    }
  }
  
  return allResults;
}

/**
 * Check if file needs slicing
 */
function shouldSliceFile(content: string): boolean {
  return content.split('\n').length > SLICE_THRESHOLD_LINES;
}

// MVP: Auto-fix orchestrator removed - no direct file editing
export interface ValidationOrchestrator extends EventEmitter {
  fileWatcher?: FileWatcherService;
  normalizationService: NormalizationService;
  aiReasoningService: AIReasoningService;
  isAutoMode: boolean;
}

const registry = getValidatorRegistry();

// Global validation orchestrator instance (MVP: removed auto-fix capabilities)
class EnhancedOrchestrator extends EventEmitter implements ValidationOrchestrator {
  public fileWatcher?: FileWatcherService;
  public normalizationService: NormalizationService;
  public aiReasoningService: AIReasoningService;
  public isAutoMode: boolean = false;
  private rateLimits = {
    free: { rpm: 10, burst: 20 },
    pro: { rpm: 60, burst: 120 },
    team: { rpm: 120, burst: 240 },
    enterprise: { rpm: 500, burst: 1000 }
  };
  private requestCounts: Map<number, Map<UserPlan, number>> = new Map();
  private lastRateLimitCleanupMinute: number = 0;
  private pendingValidations: Map<string, { timeout: NodeJS.Timeout; timestamp: number }> = new Map();
  private validationChains: Map<string, Promise<void>> = new Map();
  private validationChainSeq: Map<string, number> = new Map();
  private readonly VALIDATION_DEBOUNCE_MS = 500; // Debounce rapid changes

  constructor() {
    super();
    logger.info('Initializing Enhanced Orchestrator (MVP - validation only)');
    this.normalizationService = new NormalizationService();
    this.aiReasoningService = new AIReasoningService();
    this.setupEventHandlers();
    logger.info('Enhanced Orchestrator initialization complete');
  }

  async initializeAutoMode(watchPaths: string[]): Promise<void> {
    logger.info('Initializing auto-validation mode', { watchPaths });
    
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

    // Handle AI-generated code changes (with debounce/queue)
    this.fileWatcher.on('ai:change', (change: any) => {
      const file = change?.file;
      const content = change?.content;
      const aiTool = change?.aiTool;
      if (typeof file !== 'string' || typeof content !== 'string') {
        logger.warn('Ignoring ai:change event with invalid payload');
        return;
      }
      const allowedTools = new Set(['windsurf', 'cursor', 'copilot', 'other']);
      if (typeof aiTool !== 'string' || !allowedTools.has(aiTool)) {
        logger.warn('Ignoring ai:change event with untrusted aiTool', { aiTool });
        return;
      }
      const secret = process.env.AI_CHANGE_SECRET;
      if (secret && typeof change?.signature === 'string') {
        try {
          const expected = crypto.createHmac('sha256', secret).update(`${file}\n${aiTool}\n${content}`).digest('hex');
          if (expected !== change.signature) {
            logger.warn('Ignoring ai:change event with invalid signature', { file, aiTool });
            return;
          }
        } catch {
          logger.warn('Ignoring ai:change event due to signature validation error', { file, aiTool });
          return;
        }
      }

      logger.info(`AI change detected in ${file} by ${aiTool}`);
      this.debouncedAutoValidation(change, 'ai-generated');
    });

    // Handle human code changes (with debounce/queue)
    this.fileWatcher.on('human:change', (change: any) => {
      logger.info(`Human change detected in ${change.file}`);
      this.debouncedAutoValidation(change, 'human');
    });

    logger.info('Starting file watcher and enabling auto-validation mode...');
    await this.fileWatcher.start();
    this.isAutoMode = true;

    this.emit('autoMode:enabled');
    logger.info('Auto-validation mode enabled with file watching');
  }

  async disableAutoMode(): Promise<void> {
    if (!this.isAutoMode) return;

    if (this.fileWatcher) {
      await this.fileWatcher.stop();
      this.fileWatcher = undefined;
    }

    this.isAutoMode = false;

    this.emit('autoMode:disabled');
    logger.info('Auto-validation mode disabled');
  }

  private debouncedAutoValidation(change: any, source: string = 'ai-generated'): void {
    const filePath = change.file;
    const now = Date.now();
    
    // Cancel any pending validation for this file
    const existing = this.pendingValidations.get(filePath);
    if (existing) {
      clearTimeout(existing.timeout);
      this.pendingValidations.delete(filePath);
    }
    
    // Set up new debounced validation
    const timeout = setTimeout(async () => {
      this.pendingValidations.delete(filePath);
      const previous = this.validationChains.get(filePath) || Promise.resolve();
      const next = previous
        .catch(() => undefined)
        .then(() => this.handleAutoValidation(change, source))
        .catch(() => undefined);

      const seq = (this.validationChainSeq.get(filePath) || 0) + 1;
      this.validationChainSeq.set(filePath, seq);
      this.validationChains.set(filePath, next);
      next.finally(() => {
        if (this.validationChainSeq.get(filePath) === seq && this.validationChains.get(filePath) === next) {
          this.validationChains.delete(filePath);
          this.validationChainSeq.delete(filePath);
        }
      });

      await next;
    }, this.VALIDATION_DEBOUNCE_MS);
    
    this.pendingValidations.set(filePath, { timeout, timestamp: now });
    
    // Cleanup old entries (files not changed in last 30 seconds)
    const staleKeys: string[] = [];
    for (const [key, value] of this.pendingValidations.entries()) {
      if (now - value.timestamp > 30000) {
        staleKeys.push(key);
      }
    }
    for (const key of staleKeys) {
      const v = this.pendingValidations.get(key);
      if (v) clearTimeout(v.timeout);
      this.pendingValidations.delete(key);
    }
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
        userPlan: UserPlan.PRO, // Use pro plan for auto-validation
        mode: 'sync',
        source: source as any,
        aiTool: change.aiTool,
        preferences: {
          maxIssues: 50,
          privacyMode: 'third-party-allowed'
        }
      };

      logger.info('Validation options:', {
        language: options.language,
        mode: options.mode,
        source: options.source
      });

      const result = await orchestrateValidation(options);
      
      logger.info('Validation complete:', {
        totalIssues: result.issues.length,
        issuesBySeverity: result.summary?.countsBySeverity,
        executionTime: result.stats?.latencyMs,
        tokensUsed: result.stats?.totalTokensUsed ?? result.stats?.tokensUsed
      });
      
      // Log issues found (MVP: no auto-fix, just report)
      if (result.issues.length > 0) {
        logger.info('Issues found:', {
          issueCount: result.issues.length
        });
      } else {
        logger.info('No issues found');
      }

      this.emit('autoValidation:complete', {
        file: change.file,
        issues: result.issues.length,
        source,
        hasFixes: result.issues.filter(i => i.suggestedFix).length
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
  }

  checkRateLimit(userPlan: UserPlan): boolean {
    const plan = (this.rateLimits as any)[userPlan] ? userPlan : UserPlan.FREE;
    const limit = this.rateLimits[plan].rpm;
    const now = Date.now();
    const minute = Math.floor(now / 60000);

    const minuteMap = this.requestCounts.get(minute) || new Map<UserPlan, number>();
    const count = minuteMap.get(plan) || 0;
    if (count >= limit) {
      return false;
    }

    minuteMap.set(plan, count + 1);
    this.requestCounts.set(minute, minuteMap);

    // Cleanup at most once per minute
    if (this.lastRateLimitCleanupMinute !== minute) {
      this.lastRateLimitCleanupMinute = minute;
      for (const [m, _] of this.requestCounts.entries()) {
        if (minute - m > 5) {
          this.requestCounts.delete(m);
        }
      }
      if (this.requestCounts.size > 20) {
        const sortedMinutes = Array.from(this.requestCounts.keys()).sort((a, b) => a - b);
        const toRemove = this.requestCounts.size - 20;
        let removed = 0;
        for (let i = 0; i < sortedMinutes.length && removed < toRemove; i++) {
          const m = sortedMinutes[i];
          if (m === minute || m === minute - 1) continue;
          this.requestCounts.delete(m);
          removed++;
        }
      }
    }

    return true;
  }

  getStats(): any {
    return {
      autoMode: this.isAutoMode,
      watcherStats: this.fileWatcher?.getStatus()
    };
  }
}

// Global instance
export const enhancedOrchestrator = new EnhancedOrchestrator();

// Export for use in API routes (MVP: renamed from autoFixOrchestrator)
export { enhancedOrchestrator as validationOrchestrator };

export async function orchestrateValidation(
  options: OrchestrationOptions
): Promise<ValidationResult> {
  logger.info('Starting validation', {
    mode: options.mode || 'sync',
    source: options.source || 'manual',
    file: options.fileName || 'N/A',
    scope: options.validationScope || (options.selectionRanges?.length ? 'selection' : 'full_file'),
    contentLength: options.content?.length,
    selectionLineRange: options.selectionLineRange,
    multiFileMode: options.multiFileMode,
    fileListCount: options.fileList?.length
  });
  
  const startTime = Date.now();
  const redis = await getRedisClient();
  
  // BUILD WORKSPACE GRAPH for multi-file validation
  let workspaceGraphSummary = null;
  if (options.multiFileMode && options.fileList && options.fileList.length > 0) {
    logger.info('Building workspace graph for multi-file validation', {
      fileCount: options.fileList.length
    });
    
    const workspaceGraphManager = getWorkspaceGraphManager(process.cwd());
    
    // Add all files to workspace graph
    for (const file of options.fileList) {
      if (file.content) {
        await workspaceGraphManager.updateFile(file.path, file.content);
      }
    }
    
    workspaceGraphSummary = workspaceGraphManager.getGraphSummary();
    
    logger.info('Workspace graph built', {
      totalFiles: workspaceGraphSummary.totalFiles,
      totalNodes: workspaceGraphSummary.totalNodes,
      totalEdges: workspaceGraphSummary.totalEdges,
      nodesByKind: workspaceGraphSummary.nodesByKind,
      edgesByKind: workspaceGraphSummary.edgesByKind
    });
  }
  
  try {
    const effectivePrivacyMode: 'third-party-allowed' = 'third-party-allowed';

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
      '1.0.2', // validator version
      undefined, // rules hash
      effectivePrivacyMode
    );
    const cacheKey = generateCacheKey(contentHash);

    // 3. Determine which validators to run (moved up to define variables before cache check)
    const validatorType = options.validatorType || detectValidatorType(options);
    const allInstances = validatorManager.getValidators();
    
    // Fetch stored provider API key (needed for cache salting)
    let storedApiKey: string | undefined;
    let storedModel: string | undefined;
    let storedProvider: string | undefined;
    let storedBaseUrl: string | undefined;
    
    const aiValidatorsAll = allInstances.filter(v => v.manifest.capabilities?.requiresNetwork);
    if (aiValidatorsAll.length > 0 && options.userId) {
      try {
        const providers = await ModelProvider.find({ userId: options.userId }).sort({ updatedAt: -1 });
        const priorityOrder = ['openrouter', 'openai', 'anthropic', 'google', 'azure', 'custom'];
        let provider = providers.find(p => priorityOrder.includes(p.provider));
        if (!provider && providers.length > 0) {
          provider = providers[0];
        }
        if (provider) {
          storedApiKey = provider.apiKey;
          storedModel = provider.defaultModel;
          storedProvider = provider.provider;
          storedBaseUrl = provider.baseUrl || (provider.provider === 'openrouter' ? 'https://openrouter.ai/api/v1' : undefined);
        }
      } catch (e) {
        logger.error('Failed to fetch stored provider', { userId: options.userId, error: e });
      }
    }

    // 4. Check cache (after variables are defined)
    const skipCache = Boolean(options.skipCache);
    // FIX: Add cache versioning to invalidate stale results when AI models or validators change
    const CACHE_VERSION = 'v1'; // Bump this when deploying validator rule changes or AI model updates
    const cacheSalt = hashContent(
      JSON.stringify({
        CACHE_VERSION,
        validatorType,
        preferences: options.preferences,
        model: storedModel,
        baseUrl: storedBaseUrl,
        privacyMode: effectivePrivacyMode
      })
    );
    const saltedCacheKey = generateCacheKey(`${contentHash}:${cacheSalt}`);

    const cached = (!skipCache && redis)
      ? await redis.get(saltedCacheKey)
      : null;
    if (cached && !skipCache) {
      logger.info(`Cache hit for key: ${saltedCacheKey}`, {
        scope: options.validationScope || (options.selectionRanges?.length ? 'selection' : 'full_file'),
        contentLength: options.content?.length,
        selectionLineRange: options.selectionLineRange
      });
      
      const cachedResult = JSON.parse(cached) as ValidationResult;
      cachedResult.stats.cacheHit = true;
      cachedResult.stats.latencyMs = Date.now() - startTime;
      
      // Log to database
      await logValidation(options, cachedResult, contentHash, true);
      
      return cachedResult;
    }

    // 5. Filter validators to run
    const requestedLanguageRaw = options.language || 'javascript';
    const requestedLanguage = requestedLanguageRaw;
    const normalizedRequestedLanguage = (() => {
      const l = String(requestedLanguageRaw || '').toLowerCase();
      if (l === 'typescriptreact' || l === 'tsx') return 'typescript';
      if (l === 'javascriptreact' || l === 'jsx') return 'javascript';
      return l;
    })();
    const skipArchitectural = options.preferences?.skipArchitectural !== false; // default true (skip)
    const instancesToRun = allInstances.filter(v => {
      // Skip architectural validators (DependencyCruiser) unless explicitly enabled
      if (skipArchitectural && v.manifest.name?.toLowerCase().includes('dependency')) {
        return false;
      }

      const supportedLanguages = (v.manifest?.capabilities as any)?.supportedLanguages;
      if (supportedLanguages && Array.isArray(supportedLanguages)) {
        // Wildcard '*' means all languages are supported (used by AI validators)
        if (supportedLanguages.includes('*')) {
          return true;
        }
        
        // normalizedRequestedLanguage is already lowercase, no need to convert again
        const supportedLower = supportedLanguages.map((x: any) => String(x).toLowerCase());

        // Accept exact match
        const matches = supportedLower.includes(normalizedRequestedLanguage);

        if (!matches) return false;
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
    // MULTI-FILE MODE (MVP): Run validators per-file. Do not build a combined multi-file blob.
    let validatorResults: any[] = [];
    
    if (options.multiFileMode && options.fileList && options.fileList.length > 0) {
      logger.info('Multi-file mode: running validators per-file (MVP - no combined blob)');
      
      // Split validators into local (no network) and AI (requires network)
      const localValidators = instancesToRun.filter(v => !v.manifest.capabilities?.requiresNetwork);
      const aiValidators = instancesToRun.filter(v => v.manifest.capabilities?.requiresNetwork);
      
      logger.info(`Validator split: ${localValidators.length} local, ${aiValidators.length} AI`);
      
      // 5a. Run validators on each individual file
      const perFileResults: any[] = [];
      for (const file of options.fileList) {
        if (!file.content) continue;
        
        const fileInput = {
          content: file.content,
          fileName: file.name,
          language: options.language,
          options: { maxIssues: options.preferences?.maxIssues || 200 }
        };
        
        const fileContext: any = {
          userId: options.userId,
          privacyMode: effectivePrivacyMode,
          preferences: options.preferences,
          workspaceRoot: path.resolve(process.cwd(), '..', '..'),
          multiFileMode: false, // Validators run in single-file mode
          fileList: undefined,
          model: storedModel, // Pass stored provider model selection
          provider: storedProvider, // Pass provider type (openai, anthropic, openrouter, etc.)
          baseUrl: storedBaseUrl // Pass custom base URL for OpenRouter/custom providers
        };
        
        logger.info(`Running ${instancesToRun.length} validators on ${file.name}`);
        const fileResults = await runValidators(instancesToRun as any, fileInput, fileContext, {
          priorityMode: true,
          layeredMode: false,
          chunkedMode: false,
          userPlan: options.userPlan
        });
        
        // Tag issues with file attribution
        for (const result of fileResults) {
          for (const issue of result.issues) {
            if (!issue.metadata) issue.metadata = {};
            issue.metadata.fileName = file.name;
            issue.metadata.filePath = file.path;
          }
          (result.metadata as any) = {
            ...(result.metadata || {}),
            fileName: file.name,
            filePath: file.path
          };
        }
        
        perFileResults.push(...fileResults);
      }
      
      validatorResults = [...perFileResults];
      
    } else {
      // STANDARD SINGLE-FILE MODE
      const workspaceRoot = path.resolve(process.cwd(), '..', '..');
      const localValidators = instancesToRun.filter(v => !v.manifest.capabilities?.requiresNetwork);
      const aiValidators = instancesToRun.filter(v => v.manifest.capabilities?.requiresNetwork);

      const runnerInput: any = {
        content: redactedContent,
        fileName: options.fileName,
        language: options.language,
        options: {
          maxIssues: options.preferences?.maxIssues || 200
        }
      };

      const runnerContext = {
        userId: options.userId,
        fileName: options.fileName,
        workspaceRoot,
        multiFileMode: options.multiFileMode,
        fileList: options.fileList,
        model: storedModel,
        provider: storedProvider,
        baseUrl: storedBaseUrl,
        apiKey: storedApiKey,
        preferences: options.preferences,
        privacyMode: effectivePrivacyMode
      } as RunnerContext;

      logger.info('Orchestration options', { 
        chunkedMode: options.chunkedMode, 
        layeredMode: false,
        userPlan: options.userPlan,
        fileName: options.fileName 
      });

      // Run local validators on full content (they don't need slicing)
      const localResults = await runValidators(localValidators as any, runnerInput, runnerContext, {
        priorityMode: true,
        layeredMode: false,
        chunkedMode: false,
        sequential: false,
        userPlan: options.userPlan
      });

      // For AI validators: use slicing for large files, Villa AI for small files
      let aiResults: any[];
      if (shouldSliceFile(redactedContent)) {
        logger.info('Large file detected - using slice mode for AI validators', {
          lines: redactedContent.split('\n').length,
          threshold: SLICE_THRESHOLD_LINES
        });
        aiResults = await runSlicedValidation(
          aiValidators,
          redactedContent,
          options,
          runnerContext,
          options.fileName
        );
      } else {
        // Small file - use Villa AI input
        const villaAi = await buildVillaAiInput(workspaceRoot, options, redactedContent);
        const aiInput: any = {
          ...runnerInput,
          content: villaAi.content
        };

        aiResults = await runValidators(aiValidators as any, aiInput, runnerContext, {
          priorityMode: true,
          layeredMode: false,
          chunkedMode: false,
          sequential: false,
          userPlan: options.userPlan
        });
      }

      validatorResults = [...localResults, ...aiResults];
    }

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

    // 7. Merge results (for UI display)
    const mergedIssues = mergeResults(validatorResults);
    const sortedIssues = sortIssues(mergedIssues);
    logger.info(`Merged ${mergedIssues.length} issues for UI display`);

    // 8. Normalization and AI Reasoning Layer
    let normalizedIssues = mergedIssues;
    let curatedActions: any[] = [];
    try {
      const { normalizedIssues: ni, graph } = await enhancedOrchestrator.normalizationService.normalizeAndBuildGraph(validatorResults);
      normalizedIssues = ni;
      curatedActions = await enhancedOrchestrator.aiReasoningService.reason(normalizedIssues, graph);
      logger.info(`AI Reasoner curated ${curatedActions.length} actions`);
    } catch (reasoningError) {
      logger.error('Normalization/AI reasoning failed, using merged issues:', reasoningError);
      // Continue with merged issues instead of crashing
      normalizedIssues = mergedIssues;
      curatedActions = [];
    }

    // 9. Calculate confidence
    const confidence = calculateConfidence(normalizedIssues);
    
    // 10. Filter by priority if needed
    const maxIssues = options.preferences?.maxIssues || 100;
    const sortedNormalizedIssues = sortIssues(normalizedIssues);
    const filteredIssues = filterIssuesByPriority(sortedNormalizedIssues, maxIssues);

    logger.info('Issue counts', {
      rawIssues: rawIssues.length,
      mergedIssues: mergedIssues.length,
      returnedIssues: filteredIssues.length,
      maxIssues
    });

    // Slice first then map to avoid memory spike with large issue lists
    const issuesToLog = filteredIssues.slice(0, 200).map((i, idx) => ({
      idx,
      severity: i.severity,
      source: i.source,
      ruleId: i.ruleId,
      message: i.message,
      range: i.range,
      confidence: i.confidence,
      mergedCount: (i.metadata as any)?.mergedCount,
      sources: (i.metadata as any)?.sources
    }));
    logger.info('Merged issues (returned to UI)', { issues: issuesToLog });

    // 11. Generate summary
    const summary = generateSummary(filteredIssues, confidence);

    // 12. Calculate stats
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

    // 13. Cache result (if Redis is available)
    if (redis) {
      const ttl = getCacheTTL(validatorType);
      await redis.setEx(saltedCacheKey, ttl, JSON.stringify(result));
      logger.info(`Cached result with key: ${saltedCacheKey}, TTL: ${ttl}s`);
    }

    // 14. Log to database
    try {
      await logValidation(options, result, contentHash, false);
    } catch (logError) {
      logger.error('Failed to log validation to database:', logError);
      // Continue without failing the entire request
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
    // Use nullish coalescing to avoid NaN from undefined
    const resultTokens = result.metadata?.tokensUsed;
    const asNumber = (resultTokens !== undefined && resultTokens !== null) ? Number(resultTokens) : 0;
    tokens += Number.isFinite(asNumber) ? asNumber : 0;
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
    if (!options.userId) {
      logger.warn('Skipping validation logging: missing userId');
      return;
    }

    // Import mongoose to check connection state
    const mongoose = require('mongoose');
    if (mongoose.connection.readyState !== 1) {
      logger.warn('Skipping validation logging: database not connected');
      return;
    }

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
      startedAt: new Date(Date.now() - (result.stats.latencyMs || 0)),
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

    // Race with timeout to prevent Mongo buffering from blocking validation
    let saveTimeoutId: NodeJS.Timeout | null = null;
    const saveWithTimeout = Promise.race([
      validation
        .save()
        .catch((err: any) => {
          throw err;
        })
        .finally(() => {
          if (saveTimeoutId) clearTimeout(saveTimeoutId);
        }),
      new Promise((_, reject) => {
        saveTimeoutId = setTimeout(() => reject(new Error('DB validation.save() timeout after 2000ms')), 2000);
      })
    ]);
    try {
      await saveWithTimeout;
    } catch (saveError: any) {
      if (saveTimeoutId) {
        clearTimeout(saveTimeoutId);
        saveTimeoutId = null;
      }
      // Distinguish timeout from other failures for better debugging
      if (saveError.message?.includes('timeout')) {
        // Escalate repeated timeouts (operational visibility)
        const prev = (logValidation as any)._timeoutCount || 0;
        (logValidation as any)._timeoutCount = Math.min(1_000_000, prev + 1);
        const count = (logValidation as any)._timeoutCount;
        logger.warn('Validation document save timed out - continuing without logging', { count });
        if (count % 10 === 0) {
          logger.error('DB logging is repeatedly timing out (every 10th timeout)', { count });
        }
      } else {
        throw saveError;
      }
    }

    // Save individual results (sample for performance)
    // Configurable limit to prevent memory issues with large result sets
    const parsedMax = process.env.MAX_INDIVIDUAL_RESULTS
      ? parseInt(process.env.MAX_INDIVIDUAL_RESULTS, 10)
      : NaN;
    const maxIndividualResults = Number.isFinite(parsedMax) && parsedMax >= 0 ? parsedMax : 100;
    if (maxIndividualResults > 0 && result.issues.length > 0 && result.issues.length <= maxIndividualResults) {
      const resultDocs = result.issues.map((issue, index) => ({
        validationId: validation.id,
        issueId: issue.id || `${issue.source}-${Date.now()}-${index}-${Math.random().toString(36).substr(2, 9)}`,
        ...issue
      }));
      
      // Use bulk write with upsert to handle duplicates, also with timeout
      try {
        let insertTimeoutId: NodeJS.Timeout | null = null;
        const insertWithTimeout = Promise.race([
          ValidationResultModel.insertMany(resultDocs, { ordered: false }).finally(() => {
            if (insertTimeoutId) clearTimeout(insertTimeoutId);
          }),
          new Promise((_, reject) => {
            insertTimeoutId = setTimeout(() => reject(new Error('DB insertMany timeout')), 2000);
          })
        ]);
        await insertWithTimeout;
      } catch (error: any) {
        if (error.code === 11000) {
          logger.warn('Duplicate key error inserting validation results (ignored)', { validationId: validation.id });
        } else if (!error.message?.includes('timeout')) {
          throw error;
        }
      }
    }
  } catch (error) {
    logger.warn('Failed to log validation (non-fatal):', error);
    // Don't throw - logging failures shouldn't break validation
  }
}


