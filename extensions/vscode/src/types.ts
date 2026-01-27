export interface ValidationResult {
  validatorId: string;
  validatorType: 'static' | 'ai' | 'hybrid';
  issues: ValidationIssue[];
  metadata?: {
    executionTime?: number;
    confidence?: number;
    cached?: boolean;
  };
}

export interface ValidationIssue {
  line: number;
  column?: number;
  endLine?: number;
  endColumn?: number;
  severity: 'error' | 'warning' | 'info' | 'hint';
  message: string;
  rule?: string;
  suggestion?: string;
  fixable?: boolean;
  fix?: CodeFix;
}

export interface CodeFix {
  range: {
    startLine: number;
    startColumn: number;
    endLine: number;
    endColumn: number;
  };
  newText: string;
  description?: string;
}
