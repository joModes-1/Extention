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
import { config } from '../config';
import { logger } from '../config/logger';
import { Validation } from '../models/Validation';
import { ValidationResult as ValidationResultModel } from '../models/ValidationResult';
import { mergeResults } from './merger';
import { runValidators } from './runner';
import { FileWatcherService } from '../services/fileWatcher';
import { DiskCache } from '../services/DiskCache';
import { CreditService } from '../services/CreditService';

// Module-level counter for timeout tracking (Fix #30/53)
let timeoutCount = 0;
import { NormalizationService, AIReasoningService, CuratedAction } from '../reasoner';
import { EventEmitter } from 'events';
import * as path from 'path';
import * as fs from 'fs/promises';
import * as crypto from 'crypto';
import { ModelProvider } from '../models/ModelProvider';
import { decrypt as decryptKey } from '../utils/encryption';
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
  scope?: 'full' | 'selection'; // Alias for validationScope used in cache salt
  selectionRanges?: Array<{ start: number; end: number }>;
  selectionLineRange?: { startLine: number; endLine: number };
  source?: 'manual' | 'auto' | 'ai-generated' | 'human';
  aiTool?: 'windsurf' | 'cursor' | 'copilot' | 'other';
  privacyMode?: 'local-only' | 'third-party-allowed' | 'enterprise';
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
  /**
   * Whether this run is using a caller-supplied provider key. runner.ts reads
   * it off the context to decide if AI validators may run for a free-plan user
   * (BYOK costs the platform nothing). It was previously computed at the call
   * site and only ever logged — never placed on the context — so the gate in
   * runner.ts always read undefined and skipped every AI validator.
   */
  isByok?: boolean;
}

const VILLA_MAX_CHUNK_CHARS = 40_000;  // used only for selection-range (partial) validation
const VILLA_TRUTH_PACK_MAX_CHARS = 4_000;

function clampText(s: string, maxChars: number): string {
  if (s.length <= maxChars) return s;
  return s.slice(0, Math.max(0, maxChars - 20)) + '\n/* …truncated… */\n';
}

// Collapse 3+ consecutive blank lines to 2 — preserves all code and comments, just trims excess whitespace
function normalizeBlankLines(code: string): string {
  return code.replace(/\n{3,}/g, '\n\n');
}

// Build a compact structural map of the file (functions, classes, methods) to prepend as AI context
function buildStructuralSummary(code: string): string {
  const lines = code.split('\n');
  const entries: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const n = i + 1;

    if (/^(?:export\s+)?(?:abstract\s+)?class\s+(\w+)/.test(line)) {
      const m = line.match(/^(?:export\s+)?(?:abstract\s+)?class\s+(\w+)/);
      if (m) entries.push(`class ${m[1]} (line ${n})`);
    } else if (/^(?:export\s+)?(?:default\s+)?(?:async\s+)?function[\s*]+(\w+)/.test(line)) {
      const m = line.match(/^(?:export\s+)?(?:default\s+)?(?:async\s+)?function[\s*]+(\w+)/);
      if (m) entries.push(`function ${m[1]} (line ${n})`);
    } else if (/^(?:export\s+)?(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s*)?\(/.test(line)) {
      const m = line.match(/^(?:export\s+)?(?:const|let|var)\s+(\w+)\s*=/);
      if (m) entries.push(`const ${m[1]} (line ${n})`);
    } else if (/^\s{2,}(?:async\s+)?(\w+)\s*\([^)]*\)\s*(?::\s*\S+\s*)?\{/.test(line)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('//') && !trimmed.startsWith('*') && !trimmed.startsWith('if') && !trimmed.startsWith('for') && !trimmed.startsWith('while')) {
        const m = line.match(/(?:async\s+)?(\w+)\s*\(/);
        if (m && m[1] !== 'if' && m[1] !== 'for' && m[1] !== 'while' && m[1] !== 'switch') {
          entries.push(`  .${m[1]} (line ${n})`);
        }
      }
    }
  }

  if (entries.length === 0) return '';
  return `VILLA_STRUCTURE:\n${entries.join('\n')}\n`;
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
      // Fix: Only add newline up to the line BEFORE the end of selection, not end of file
      endChar += lines[i].length + (i < endLine - 1 ? 1 : 0);
    }

    // Clamp to content bounds (important when selection ends on last line without trailing newline)
    startChar = Math.max(0, Math.min(redactedContent.length, startChar));
    endChar = Math.max(0, Math.min(redactedContent.length, endChar));
    
    // Validate range - start must be strictly before end (allow empty selection edge case)
    // Fix: Use > instead of >= to handle single-character selections properly
    if (startChar > endChar) {
      logger.warn('Invalid selection range - start > end, using full file', { startChar, endChar });
      effectiveSelectionRanges = undefined;
    } else if (startChar === endChar) {
      // Empty selection - this is valid (cursor position), use minimal range
      // MINOR FIX #8: Removed unnecessary warning for valid cursor position
      effectiveSelectionRanges = [{ start: startChar, end: Math.min(startChar + 1, redactedContent.length) }];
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
  
  // No limit — always send the full file. For repo-wide validation the orchestrator
  // slices at the file level, so individual file content is always sent complete.
  const truthPack = await buildTruthPack(workspaceRoot, options.fileName, redactedContent);
  const structureSummary = buildStructuralSummary(redactedContent);
  const fullContent = `${truthPack}\nVILLA_TARGET_MODE: full-file\n${structureSummary}\n${redactedContent}`;

  logger.info('[AI Input] full-file (no limit)', {
    fileChars: redactedContent.length,
    promptChars: fullContent.length,
    estimatedInputTokens: Math.ceil(fullContent.length / 4)
  });

  return { mode: 'full', content: fullContent };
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

  // MAJOR FIX #1: Ensure effectiveOverlap doesn't cause 1-line increments (performance issue)
  // Minimum forward progress should be at least 10% of slice size or 10 lines
  // CRITICAL: Must be at least 1 to guarantee forward progress and prevent infinite loop
  const MIN_PROGRESS = Math.max(1, Math.max(10, Math.floor(SLICE_SIZE_LINES * 0.1)));
  // MAJOR FIX #14/46/64: Hard upper bound to prevent infinite loop
  const MAX_SAFE_OVERLAP = SLICE_SIZE_LINES - MIN_PROGRESS;
  const effectiveOverlap = Math.max(0, Math.min(
    SLICE_OVERLAP_LINES >= SLICE_SIZE_LINES
      ? Math.max(0, SLICE_SIZE_LINES - MIN_PROGRESS)
      : Math.min(SLICE_OVERLAP_LINES, SLICE_SIZE_LINES - MIN_PROGRESS),
    MAX_SAFE_OVERLAP
  ));
  if (effectiveOverlap !== SLICE_OVERLAP_LINES) {
    logger.warn('Invalid slice overlap configuration; clamping overlap to ensure progress', {
      fileName,
      SLICE_SIZE_LINES,
      SLICE_OVERLAP_LINES,
      effectiveOverlap,
      minProgress: MIN_PROGRESS
    });
  }
  
  const sliceRanges: Array<{ start0: number; end0: number }> = [];
  let start0 = 0;
  let iterations = 0;
  const MAX_ITERATIONS = 10000; // MAJOR FIX #14/46/64: Hard limit to prevent infinite loop
  while (start0 < totalLines) {
    iterations++;
    if (iterations > MAX_ITERATIONS) {
      throw new Error(`Slice iteration limit exceeded for ${fileName}. Check SLICE configuration.`);
    }
    const end0 = Math.min(start0 + SLICE_SIZE_LINES, totalLines);
    sliceRanges.push({ start0, end0 });
    if (end0 >= totalLines) break;
    const nextStart = Math.max(0, end0 - effectiveOverlap);
    // MAJOR FIX #14/46/64: Ensure forward progress
    if (nextStart <= start0) {
      logger.error(`Slice algorithm not making progress at line ${start0}, forcing advance`);
      start0 = end0; // Force progress
    } else {
      start0 = nextStart;
    }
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
    enterprise: { rpm: 500, burst: 1000 },
    byok: { rpm: 60, burst: 120 }  // BYOK users get pro-level throughput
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
          // MAJOR FIX #2: HMAC with domain separation and length-prefixing to prevent length extension
          // Format: HMAC(key, domain || length || '\0' || data || length || '\0' || data...)
          // The null byte (\0) ensures the boundary cannot be spoofed by appending data
          const fileLen = Buffer.byteLength(file, 'utf8');
          const aiToolLen = Buffer.byteLength(aiTool, 'utf8');
          const contentLen = Buffer.byteLength(content, 'utf8');
          
          // Domain separation prefix prevents cross-protocol attacks
          const domain = Buffer.from('ai-change-v1');
          
          // Build payload with explicit length-prefixing and null delimiters
          const payload = Buffer.concat([
            domain,
            Buffer.from(`file:${fileLen}\0`),
            Buffer.from(file, 'utf8'),
            Buffer.from(`tool:${aiToolLen}\0`),
            Buffer.from(aiTool, 'utf8'),
            Buffer.from(`content:${contentLen}\0`),
            Buffer.from(content, 'utf8')
          ]);
          
          const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
          // MINOR FIX #10: Use timing-safe comparison to prevent timing attacks
          const providedSig = Buffer.from(change.signature || '', 'hex');
          const expectedSig = Buffer.from(expected, 'hex');
          if (providedSig.length !== expectedSig.length || !crypto.timingSafeEqual(providedSig, expectedSig)) {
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
        .catch((err) => {
          // Log chain errors instead of silently swallowing
          if (err) logger.warn('Previous validation in chain failed', { filePath, error: err.message });
          return undefined;
        })
        .then(() => this.handleAutoValidation(change, source))
        .catch((err) => {
          // Log validation errors for debugging
          logger.error('Auto-validation failed', { filePath, source, error: err.message });
          // Fix #17/40: Don't re-throw - handle error locally to prevent unhandled rejection
          // The error is already logged, and cleanup will happen in finally
          return undefined; // Return undefined to allow chain to continue
        });

      // Atomically increment seq to prevent race conditions
      const seq = (this.validationChainSeq.get(filePath) || 0) + 1;
      this.validationChainSeq.set(filePath, seq);
      this.validationChains.set(filePath, next);
      
      // Fix: Use seq capture in closure to ensure cleanup happens for correct entry
      const capturedSeq = seq;
      // Fix #18/41: Improve cleanup race condition handling with double-check pattern
      const cleanup = () => {
        // Double-check pattern: verify both seq and chain match
        const currentSeq = this.validationChainSeq.get(filePath);
        const currentChain = this.validationChains.get(filePath);
        
        if (currentSeq === capturedSeq && currentChain === next) {
          this.validationChains.delete(filePath);
          this.validationChainSeq.delete(filePath);
          logger.debug('Cleaned up validation chain', { filePath, seq: capturedSeq });
        } else if (currentSeq !== capturedSeq && currentSeq !== undefined) {
          // A newer validation has started, don't cleanup (it will cleanup itself)
          logger.debug('Skipping cleanup - newer validation exists', { filePath, capturedSeq, currentSeq });
        }
        // If currentSeq is undefined, chain was already cleaned up - no action needed
      };
      
      next.then(cleanup, cleanup); // Cleanup on both success and error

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
          privacyMode: change.preferences?.privacyMode ?? 'third-party-allowed'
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

  checkRateLimit(userPlan: UserPlan | 'byok'): boolean {
    this._cleanupRateLimitIfNeeded();

    const plan: UserPlan = (this.rateLimits as any)[userPlan] ? (userPlan as UserPlan) : UserPlan.FREE;
    const limit = (this.rateLimits as any)[plan].rpm;
    const now = Date.now();
    const minute = Math.floor(now / 60000);

    const minuteMap = this.requestCounts.get(minute) || new Map<UserPlan, number>();
    const count = minuteMap.get(plan) || 0;
    if (count >= limit) {
      return false;
    }

    minuteMap.set(plan, count + 1);
    this.requestCounts.set(minute, minuteMap);

    return true;
  }
  
  // Fix #19/42: Safer cleanup pattern - collect keys first, then delete
  // Fix #20/43: Periodic cleanup to prevent unbounded growth during idle periods
  private lastRateLimitCleanupTime: number = 0;
  private readonly RATE_LIMIT_CLEANUP_INTERVAL_MS = 60000; // 1 minute
  
  private _cleanupRateLimitIfNeeded(): void {
    const now = Date.now();
    if (now - this.lastRateLimitCleanupTime < this.RATE_LIMIT_CLEANUP_INTERVAL_MS) {
      return; // Not time for cleanup yet
    }
    this.lastRateLimitCleanupTime = now;
    
    const currentMinute = Math.floor(now / 60000);
    const keysToDelete: number[] = [];
    
    // Collect keys to delete first (safer than deleting during iteration)
    for (const [m, _] of this.requestCounts.entries()) {
      if (currentMinute - m > 5) {
        keysToDelete.push(m);
      }
    }
    
    // Now delete the collected keys
    for (const m of keysToDelete) {
      this.requestCounts.delete(m);
    }
    
    // Dynamic size limit: keep at most 50 entries
    const MAX_RATE_LIMIT_ENTRIES = 50;
    if (this.requestCounts.size > MAX_RATE_LIMIT_ENTRIES) {
      const sortedMinutes = Array.from(this.requestCounts.keys()).sort((a, b) => a - b);
      const toRemove = this.requestCounts.size - MAX_RATE_LIMIT_ENTRIES;
      let removed = 0;
      for (let i = 0; i < sortedMinutes.length && removed < toRemove; i++) {
        const m = sortedMinutes[i];
        // Keep current and previous minute for rate calculations
        if (m === currentMinute || m === currentMinute - 1) continue;
        this.requestCounts.delete(m);
        removed++;
      }
    }
  }

  getStats(): any {
    return {
      autoMode: this.isAutoMode,
      watcherStats: this.fileWatcher?.getStatus()
    };
  }
}

// Single authoritative instance — validationOrchestrator alias removed (C-09/D-19).
export const enhancedOrchestrator = new EnhancedOrchestrator();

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
    // Respect the user's privacy preference — 'local-only' must never send code to
    // third-party AI providers. Previously this was hardcoded to 'third-party-allowed'
    // regardless of what the user chose (S-27 / L-01).
    const effectivePrivacyMode: 'local-only' | 'third-party-allowed' | 'enterprise' =
      options.privacyMode === 'local-only' ? 'local-only' : (options.privacyMode ?? 'third-party-allowed');

    // 1. Redact sensitive data, then normalize whitespace.
    // redactEmails: true — user code containing email addresses must not be forwarded
    // to AI providers (SEC-P1-15).
    const { content: rawRedacted, redactionCount } = redactSensitiveData(
      options.content,
      { redactEmails: true, redactPhones: true }
    );
    const redactedContent = normalizeBlankLines(rawRedacted);

    if (redactionCount > 0) {
      logger.info(`Redacted ${redactionCount} sensitive items from content`);
    }

    // 2. Generate cache key
    const contentHash = hashContent(
      options.multiFileMode && options.fileList ? JSON.stringify(options.fileList) : redactedContent,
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
    // Only FREE plan users can supply their own API key (BYOK); paid plans always use backend credentials
    const isFreeUser = !options.userPlan || options.userPlan === UserPlan.FREE;
    if (isFreeUser && aiValidatorsAll.length > 0 && options.userId) {
      try {
        const providers = await ModelProvider.find({ userId: options.userId }).sort({ updatedAt: -1 });
        const priorityOrder = ['openrouter', 'openai', 'anthropic', 'google', 'azure', 'custom'];
        let provider = providers.find(p => priorityOrder.includes(p.provider));
        if (!provider && providers.length > 0) {
          provider = providers[0];
        }
        if (provider) {
          // Decrypt the stored key — may be plaintext (legacy) or AES-256-GCM encrypted (S-07).
          storedApiKey = decryptKey(provider.apiKey);
          storedModel = provider.defaultModel;
          storedProvider = provider.provider;
          storedBaseUrl = provider.baseUrl || (provider.provider === 'openrouter' ? 'https://openrouter.ai/api/v1' : undefined);
        }
      } catch (e) {
        logger.error('Failed to fetch stored provider', { userId: options.userId, error: e });
      }
    }

    // Fall back to platform-level provider env vars for non-BYOK users
    if (!storedApiKey && process.env.PLATFORM_API_KEY) {
      storedApiKey = process.env.PLATFORM_API_KEY;
      storedProvider = process.env.PLATFORM_PROVIDER || 'openrouter';
      storedBaseUrl = process.env.PLATFORM_BASE_URL || 'https://openrouter.ai/api/v1';
      storedModel = storedModel || process.env.PLATFORM_MODEL || 'anthropic/claude-3.5-sonnet';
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
        privacyMode: effectivePrivacyMode,
        // Fix: Include user plan to prevent cache poisoning (free vs pro results)
        userPlan: options.userPlan || 'free',
        // Include validation scope to prevent selection vs full-file cache mismatch
        scope: options.validationScope || 'full'
      })
    );
    const saltedCacheKey = generateCacheKey(`${contentHash}:${cacheSalt}`);

    // Check disk cache — IDE-agnostic, persists across restarts and Redis downtime
    let cachedResult: ValidationResult | null = null;
    if (!skipCache) {
      cachedResult = await DiskCache.get(saltedCacheKey);
      if (cachedResult) {
        logger.info(`Disk cache hit for key: ${saltedCacheKey}`, {
          scope: options.validationScope || (options.selectionRanges?.length ? 'selection' : 'full_file'),
          contentLength: options.content?.length
        });
        cachedResult.stats.cacheHit = true;
        cachedResult.stats.latencyMs = Date.now() - startTime;
        await logValidation(options, cachedResult, contentHash, true);
        return cachedResult;
      }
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
      
      // 5a. Run validators on each individual file with concurrency limit
      // Fix #21/44: Use iterative processing instead of recursion to prevent stack overflow
      const perFileResults: any[] = [];
      const MAX_CONCURRENT_FILES = 5; // Prevent resource exhaustion
      const fileQueue = [...options.fileList];
      
      while (fileQueue.length > 0) {
        const batch = fileQueue.splice(0, MAX_CONCURRENT_FILES);
        if (batch.length === 0) break;
        
        // Fix #27/50: Proper queue processing with controlled concurrency
        await Promise.all(batch.map(async (file) => {
          if (!file.content) return;

          const fileInput = {
            content: normalizeBlankLines(file.content),
            fileName: file.name,
            language: (file as any).language || options.language,
            options: { maxIssues: options.preferences?.maxIssues || 200 }
          };
          
          const fileContext: any = {
            userId: options.userId,
            privacyMode: effectivePrivacyMode,
            preferences: options.preferences,
            workspaceRoot: path.resolve(process.cwd(), '..', '..'),
            multiFileMode: false, // Validators run in single-file mode
            fileList: undefined,
            model: storedModel,
            provider: storedProvider,
            baseUrl: storedBaseUrl,
            apiKey: storedApiKey,
            isByok: !!storedApiKey
          };
          
          logger.info(`Running ${instancesToRun.length} validators on ${file.name}`);
          try {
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
          } catch (fileError: any) {
            logger.error(`Failed to validate file ${file.name}`, { error: fileError?.message });
            // Continue processing other files
          }
        }));
        // Next batch will be processed in the while loop iteration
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
        privacyMode: effectivePrivacyMode,
        isByok: !!storedApiKey
      } as RunnerContext;

      const isByok = !!storedApiKey;
      logger.info('Orchestration options', {
        chunkedMode: options.chunkedMode,
        layeredMode: false,
        userPlan: options.userPlan,
        isByok,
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
      // Fix: Destructure safely with defaults to prevent undefined issues on partial failure
      const normalizationResult = await enhancedOrchestrator.normalizationService.normalizeAndBuildGraph(validatorResults);
      const ni = normalizationResult?.normalizedIssues ?? mergedIssues;
      const graph = normalizationResult?.graph ?? { nodes: [], edges: [] };
      normalizedIssues = ni;
      // Only run reasoning if we have valid normalized issues
      if (graph && normalizedIssues.length > 0) {
        curatedActions = await enhancedOrchestrator.aiReasoningService.reason(normalizedIssues, graph);
      } else {
        curatedActions = [];
      }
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
      creditsUsed: calculateCreditsUsed(validatorResults),
      totalTokensUsed: calculateTokensUsed(validatorResults),
      totalInputTokens: calculateSplitTokens(validatorResults).input,
      totalOutputTokens: calculateSplitTokens(validatorResults).output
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

    // 13. Credits already deducted atomically by middleware - no double deduction
    // The CreditService.reserveAndDeduct() in checkCreditsMiddleware ensures
    // TOCTOU-safe credit handling. Log the usage for tracking only.
    if (options.userId && stats.totalTokensUsed) {
      logger.info(`Validation completed for user ${options.userId}. Tokens used: ${stats.totalTokensUsed}`);
    }

    // 14. Log to database
    try {
      await logValidation(options, result, contentHash, false);
    } catch (logError) {
      logger.error('Failed to log validation to database:', logError);
      // Continue without failing the entire request
    }

    // 15. Write to disk cache — shared across all IDEs, persists across restarts
    try {
      const baseTtl = getCacheTTL(validatorType);
      // Use a short TTL for 0-issue AI results: if parsing silently failed, we don't
      // want to serve the empty result for 2 hours. Re-validate after 10 minutes.
      const ttl = (filteredIssues.length === 0 && (stats.aiCalls ?? 0) > 0) ? 600 : baseTtl;
      await DiskCache.set(saltedCacheKey, result, ttl);
      logger.info(`Disk cache written for key: ${saltedCacheKey}, TTL: ${ttl}s`);
    } catch (cacheError) {
      logger.error('Failed to write disk cache:', cacheError);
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
  // Fix #29/52: Add null/type check before accessing content
  const content = typeof options.content === 'string' 
    ? options.content.slice(0, 1000) 
    : ''; // Check first 1000 chars
  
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

  // MINOR FIX #12: Add null-safety check for issues array
  if (issues && Array.isArray(issues)) {
    for (const issue of issues) {
      countsBySeverity[issue.severity]++;
      sources.add(issue.source);
      
      if (issue.tags?.includes('security')) securityCount++;
      if (issue.tags?.includes('accessibility')) accessibilityCount++;
      if (issue.tags?.includes('performance')) performanceCount++;
    }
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

function calculateCreditsUsed(results: any[]): number {
  // Fractional credits from actual AI token counts (2000 tokens = 1 credit).
  // Display should floor() this value so balance only decreases.
  let tokens = 0;
  for (const result of results) {
    const t = result.metadata?.tokensUsed;
    const n = t !== undefined ? Number(t) : 0;
    tokens += Number.isFinite(n) ? n : 0;
  }
  return tokens / 2000;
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

/** Sum the REAL provider input/output token counts each AI validator reported
 *  (metadata.inputTokens / metadata.outputTokens). Used for per-user tracking
 *  and OpenRouter cost calculation. */
function calculateSplitTokens(results: any[]): { input: number; output: number } {
  let input = 0, output = 0;
  for (const result of results) {
    const i = Number(result.metadata?.inputTokens);
    const o = Number(result.metadata?.outputTokens);
    if (Number.isFinite(i)) input += i;
    if (Number.isFinite(o)) output += o;
  }
  return { input, output };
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
      userPlan: options.userPlan,
      fileName: options.fileName,
      fileType: options.fileType,
      language: options.language,
      hash,
      validatorVersion: result.meta?.validatorVersion || '1.0.0',
      rulesHash: result.meta?.rulesHash,
      linesReviewed: options.content ? options.content.split('\n').length : 0,
      mode: options.mode,
      status: 'succeeded',
      startedAt: new Date(Date.now() - (result.stats.latencyMs || 0)),
      completedAt: new Date(),
      latencyMs: result.stats.latencyMs,
      cacheHit,
      costEstimate: result.stats.creditsUsed,
      summary: {
        issuesBySeverity: result.summary.countsBySeverity,
        confidenceAvg: result.summary.confidenceAvg,
        sources: result.summary.topSources
      }
    });

    // Race with timeout to prevent Mongo buffering from blocking validation
    // MAJOR FIX #6: Use strong reference with cleanup instead of WeakRef
    // WeakRef creates race condition where GC could collect between deref() and use
    const saveState = { completed: false, timeoutId: null as NodeJS.Timeout | null };
    
    const clearSaveTimeout = () => {
      if (saveState.timeoutId) {
        clearTimeout(saveState.timeoutId);
        saveState.timeoutId = null;
      }
    };
    
    const saveWithTimeout = Promise.race([
      validation
        .save()
        .then((doc: any) => {
          saveState.completed = true;
          clearSaveTimeout();
          return doc;
        })
        .catch((err: any) => {
          saveState.completed = true;
          clearSaveTimeout();
          throw err;
        }),
      new Promise((_, reject) => {
        saveState.timeoutId = setTimeout(() => {
          if (!saveState.completed) {
            // MAJOR FIX #19/51/69: Clear timeout before rejecting to prevent race
            clearSaveTimeout();
            reject(new Error('DB validation.save() timeout after 10000ms'));
          }
        }, 10000);
      })
    ]);
    
    try {
      await saveWithTimeout;
    } catch (saveError: any) {
      clearSaveTimeout();
      // Distinguish timeout from other failures for better debugging
      if (saveError.message?.includes('timeout')) {
        // Fix #30/53: Use module-level counter with periodic reset instead of function property
        timeoutCount = Math.min(1000, timeoutCount + 1);
        const count = timeoutCount;
        logger.warn('Validation document save timed out - continuing without logging', { count });
        // Reset counter periodically to prevent unbounded growth
        if (timeoutCount >= 1000) {
          timeoutCount = 0;
        }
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
      // Bug fix: Proper timeout cleanup to prevent memory leaks
      try {
        let insertTimeoutId: NodeJS.Timeout | null = null;
        let insertCompleted = false;
        
        const clearInsertTimeout = () => {
          if (insertTimeoutId) {
            clearTimeout(insertTimeoutId);
            insertTimeoutId = null;
          }
        };
        
        // MAJOR FIX #27: Clear timeout in both race participants
        const insertWithTimeout = Promise.race([
          // DI-09: ordered:false meant partial-batch failures were swallowed silently.
          // Use ordered:true so the first failure throws and we can log and count it.
          // Duplicate-key errors (11000) are caught below and treated as warnings.
          ValidationResultModel.insertMany(resultDocs, { ordered: true })
            .then((docs: any) => {
              insertCompleted = true;
              clearInsertTimeout();
              return docs;
            })
            .catch((err: any) => {
              insertCompleted = true;
              clearInsertTimeout();
              throw err;
            }),
          new Promise((_, reject) => {
            insertTimeoutId = setTimeout(() => {
              if (!insertCompleted) {
                clearInsertTimeout(); // MAJOR FIX #27: Clear timeout on timeout path too
                reject(new Error('DB insertMany timeout'));
              }
            }, 2000);
          })
        ]);
        
        await insertWithTimeout;
      } catch (error: any) {
        if (error.code === 11000) {
          logger.warn('Duplicate key error inserting validation results (ignored)', { validationId: validation.id });
        } else if (error.message?.includes('timeout')) {
          logger.warn('InsertMany timed out, continuing without saving individual results');
        } else {
          throw error;
        }
      }
    }
  } catch (error) {
    logger.warn('Failed to log validation (non-fatal):', error);
    // Don't throw - logging failures shouldn't break validation
  }
}


