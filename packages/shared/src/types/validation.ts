import { z } from 'zod';

// Severity levels
export enum Severity {
  CRITICAL = 'critical',
  MAJOR = 'major',
  MINOR = 'minor',
  INFO = 'info'
}

// Validator types
export enum ValidatorType {
  CODE = 'code',
  TEXT = 'text',
  DESIGN = 'design'
}

// Validator sources
export enum ValidatorSource {
  ESLINT = 'eslint',
  ESLINT_READY = 'eslint-ready',
  FLAKE8 = 'flake8',
  SEMGREP = 'semgrep',
  AXE_CORE = 'axe-core',
  GPT4 = 'gpt-4',
  CLAUDE = 'claude-3',
  GEMINI = 'gemini-pro',
  GROQ_LLAMA = 'groq-llama',
  GROQ_LLAMA_70B = 'groq-llama-70b',
  GROQ_LLAMA_70B_ALT = 'groq-llama-70b-alt',
  LOCAL_GRAMMAR = 'local-grammar',
  CONTRAST = 'contrast-checker',
  CROSS_VALIDATOR = 'cross-validator'
}

// Range in file
export interface Range {
  startLine: number;
  startCol: number;
  endLine: number;
  endCol: number;
}

// Suggested fix
export interface SuggestedFix {
  description: string;
  replacement: string;
  range: Range;
  /** The exact original source the replacement is meant to replace. Used to
   *  re-anchor a fix to where it actually appears (AI line numbers drift). */
  existingCode?: string;
}

// Issue types (more granular than ValidatorType)
export enum IssueType {
  BUG = 'bug',
  SECURITY = 'security', 
  PERFORMANCE = 'performance',
  STYLE = 'style',
  QUALITY = 'quality',
  CODE = 'code',
  TEXT = 'text',
  DESIGN = 'design'
}

// Validation issue
export interface Issue {
  id: string;
  type: IssueType | ValidatorType | string; // Support multiple type formats
  source: ValidatorSource | string; // Support dynamic sources
  ruleId?: string;
  message: string;
  severity: Severity;
  confidence: number; // 0-1
  range: Range;
  suggestedFix?: SuggestedFix;
  docsUrl?: string;
  metadata?: Record<string, any>;
  tags?: string[];
}

// Validation summary
export interface ValidationSummary {
  countsBySeverity: {
    critical: number;
    major: number;
    minor: number;
    info: number;
  };
  topSources: string[];
  confidenceAvg: number;
  securityCount?: number;
  accessibilityCount?: number;
  performanceCount?: number;
  firstSeen?: Date;
}

// Validation stats
export interface ValidationStats {
  cacheHit: boolean;
  latencyMs: number;
  validatorsRun: string[];
  aiCalls?: number;
  /** @deprecated use creditsUsed */
  costEstimate?: number;
  creditsUsed?: number;       // tokens / 2000, floor-display in UI
  tokensUsed?: number;
  totalTokensUsed?: number;
  // Real provider input/output token split (summed across AI validators),
  // used for per-user tracking and OpenRouter cost calculation.
  totalInputTokens?: number;
  totalOutputTokens?: number;
  // Additional fields used by runner
  validatorId?: string;
  validatorName?: string;
  executionTime?: number;
  error?: string;
}

// Validation result
export interface ValidationResult {
  issues: Issue[]; // Merged issues for UI display (cleaner, grouped)
  rawIssues?: Issue[]; // Raw unmerged issues for AI Fix Engine (accurate, individual)
  summary: ValidationSummary;
  stats: ValidationStats;
  meta?: {
    validatorVersion: string;
    rulesHash: string;
  };
  validationComplete?: boolean; // Indicates if all validation layers have completed
  layersCompleted?: string; // Which layers have completed (e.g., "layer1,layer2,layer3")
}

// Validation request schemas
export const ValidationRequestSchema = z.object({
  fileName: z.string().optional(),
  fileType: z.enum(['code', 'text', 'design']).optional(),
  language: z.string().optional(),
  content: z.string(),
  validationScope: z.enum(['full_file', 'selection']).optional(),
  selectionRanges: z.array(z.object({
    start: z.number(),
    end: z.number()
  })).optional(),
  selectionLineRange: z.object({
    startLine: z.number(),
    endLine: z.number()
  }).optional(),
  preferences: z.object({
    privacyMode: z.enum(['local-only', 'third-party-allowed', 'enterprise']).optional(),
    styleGuide: z.string().optional(),
    tone: z.string().optional(),
    maxIssues: z.number().optional(),
    severityFilter: z.array(z.enum(['critical', 'major', 'minor', 'info'])).optional()
  }).optional()
});

export type ValidationRequest = z.infer<typeof ValidationRequestSchema>;

// Batch validation
export interface BatchValidationRequest {
  files: Array<{
    fileName: string;
    fileType?: string;
    language?: string;
    content: string;
  }>;
  preferences?: ValidationRequest['preferences'];
}

export interface BatchValidationResult {
  files: Array<{
    fileName: string;
    issues: Issue[];
    summary: ValidationSummary;
    stats: ValidationStats;
  }>;
  summary: ValidationSummary;
  jobId?: string;
}

// Async validation
export interface AsyncValidationResponse {
  jobId: string;
  status?: 'queued' | 'running' | 'completed' | 'failed';
  estimatedTime?: number;
}

// Feedback
export interface Feedback {
  validationId: string;
  issueId: string;
  accepted: boolean;
  rating?: number;
  comment?: string;
  timestamp: Date;
}

// WebSocket events
export enum WebSocketEvent {
  VALIDATION_STARTED = 'validation.started',
  VALIDATION_PROGRESS = 'validation.progress',
  VALIDATION_RESULT = 'validation.result',
  ALERT_QUOTA = 'alert.quota',
  BILLING_UPDATE = 'billing.update'
}

export interface ValidationProgress {
  jobId: string;
  stage: 'queued' | 'running-local' | 'running-ai' | 'aggregating' | 'completed';
  percent: number;
  message?: string;
}
