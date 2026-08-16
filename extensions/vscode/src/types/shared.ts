// Local types for VS Code extension (copied from shared package)

export type Severity = 'error' | 'warning' | 'info' | 'minor' | 'major' | 'critical';

export interface ValidationResult {
  issues: Issue[]; // Merged issues for UI display
  rawIssues?: Issue[]; // Raw unmerged issues for AI Fix Engine
  metadata: ValidationMetadata;
  validatorId?: string;
  summary?: {
    total: number;
    errors: number;
    warnings: number;
    info: number;
  };
}

export interface Issue {
  id: string;
  message: string;
  severity: Severity;
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;
  validator: string;
  ruleId?: string;
  rule?: string;
  suggestion?: string;
  confidence?: number;
  tags?: string[];
  suggestedFix?: SuggestedFix;
  fix?: {
    range: {
      startLine: number;
      startColumn: number;
      endLine: number;
      endColumn: number;
    };
    newText: string;
    description?: string;
  };
  source?: string;
  range?: any;
  docsUrl?: string;
}

export interface SuggestedFix {
  description: string;
  replacement: string;
  range?: {
    start: { line: number; character: number };
    end: { line: number; character: number };
  };
}

export interface ValidationMetadata {
  validatorVersion: string;
  executionTime: number;
  validatorsUsed: string[];
  language?: string;
  fileName?: string;
  contentLength?: number;
  /** AI provider used for local (BYOK) validation. */
  provider?: string;
  /** Model id used for local (BYOK) validation. */
  model?: string;
  /** Input/output token counts from the provider when available. */
  inputTokens?: number;
  outputTokens?: number;
}

export interface ValidationRequest {
  content: string;
  language: string;
  fileName?: string;
  source?: string; // 'manual' | 'auto' | 'ai-generated'
  options?: ValidationOptions;
  preferences?: any;
  validationScope?: 'full_file' | 'selection';
  selectionRanges?: any;
  selectionLineRange?: { startLine: number; endLine: number };
}

export interface AsyncValidationResponse {
  success: boolean;
  data: {
    jobId: string;
    status: string;
    message: string;
  };
}

export interface ValidationOptions {
  enabledValidators?: string[];
  severity?: 'error' | 'warning' | 'info';
  maxIssues?: number;
  chunkedMode?: boolean; // Enable progressive chunked validation for large files
}

// WebSocket Events
export enum WebSocketEvent {
  VALIDATION_STARTED = 'validation.started',
  VALIDATION_PROGRESS = 'validation.progress',
  VALIDATION_RESULT = 'validation.result',
  VALIDATION_FAILED = 'validation.failed'
}
