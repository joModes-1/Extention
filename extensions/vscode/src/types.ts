// Re-export shared types for backward compatibility
export * from './shared';

// Legacy types (deprecated - use shared types instead)
export interface LegacyValidationResult {
  validatorId: string;
  validatorType: 'static' | 'ai' | 'hybrid';
  issues: LegacyValidationIssue[];
  metadata?: {
    executionTime?: number;
    confidence?: number;
    cached?: boolean;
  };
}

export interface LegacyValidationIssue {
  line: number;
  column?: number;
  endLine?: number;
  endColumn?: number;
  severity: 'error' | 'warning' | 'info' | 'hint';
  message: string;
  rule?: string;
  suggestion?: string;
  fixable?: boolean;
  fix?: LegacyCodeFix;
}

export interface LegacyCodeFix {
  range: {
    startLine: number;
    startColumn: number;
    endLine: number;
    endColumn: number;
  };
  newText: string;
  description?: string;
}
