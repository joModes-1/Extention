// Local types for the CLI — mirrors the backend `Issue`/`ValidationResult`
// shape (packages/shared) and the VS Code extension's types/shared.ts so the
// CLI consumes the same API responses without depending on the shared package
// at runtime (esbuild externalizes @ai-validator/shared).

export type Severity =
  | 'error'
  | 'warning'
  | 'info'
  | 'hint'
  | 'minor'
  | 'major'
  | 'critical';

export interface Range {
  startLine: number;
  startCol: number;
  endLine: number;
  endCol: number;
}

export interface SuggestedFix {
  description?: string;
  replacement: string;
  existingCode?: string;
  range?: Range;
}

export interface Issue {
  id?: string;
  message: string;
  severity: Severity;
  line?: number;
  column?: number;
  endLine?: number;
  endColumn?: number;
  range?: Range;
  ruleId?: string;
  source?: string;
  validator?: string;
  confidence?: number;
  tags?: string[];
  suggestedFix?: SuggestedFix;
  /** Legacy fix shape some formatters still read. */
  fix?: {
    description?: string;
    edits?: Array<{ range: { start: number; end: number }; newText: string }>;
  };
  docsUrl?: string;
  /** Attached by the CLI when aggregating multi-file results. */
  fileName?: string;
}

export interface ValidationMetadata {
  validatorVersion?: string;
  executionTime?: number;
  validatorsUsed?: string[];
  cached?: boolean;
  cacheHit?: boolean;
  model?: string;
  provider?: string;
  [key: string]: unknown;
}

export interface ValidationResult {
  issues: Issue[];
  rawIssues?: Issue[];
  fileName?: string;
  timestamp?: string;
  duration?: number;
  stats?: { totalTokensUsed?: number; [k: string]: unknown };
  metadata?: ValidationMetadata;
}

export interface ValidationRequest {
  content: string;
  fileName: string;
  language?: string;
  fileType?: 'code' | 'text' | 'design';
  preferences?: {
    maxIssues?: number;
    privacyMode?: string;
    severityFilter?: string[];
  };
}

// ── Chatbot intent plan ──
export type PlanScope = 'file' | 'files' | 'project' | 'git-changed' | 'none';

export interface ChatPlan {
  scope: PlanScope;
  /** Explicit relative/absolute paths the user named (comma-separated etc.). */
  paths?: string[];
  /** Glob-ish include patterns for project scope (e.g. "*.ts"). */
  patterns?: string[];
  /** Conversational reply shown above the findings. */
  reply: string;
  /** Remaining credit balance after this call (display credits). Platform users only. */
  creditBalance?: number;
}
