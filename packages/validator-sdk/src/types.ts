/**
 * Core types for the Validator SDK
 */

export interface ValidatorPlugin {
  id: string;
  name: string;
  version: string;
  type: 'static' | 'ai' | 'hybrid' | 'custom';
  supportedLanguages?: string[];
  supportedFileTypes?: string[];
  capabilities: ValidatorCapabilities;
  metadata?: PluginMetadata;
}

export interface ValidatorCapabilities {
  incremental: boolean;
  batch: boolean;
  streaming: boolean;
  quickFix: boolean;
  contextAware: boolean;
  privacyCompliant: boolean;
  offlineCapable: boolean;
  requiresNetwork: boolean;
}

export interface PluginMetadata {
  author?: string;
  license?: string;
  repository?: string;
  homepage?: string;
  description?: string;
  tags?: string[];
  dependencies?: Record<string, string>;
}

export interface ValidationInput {
  content: string;
  fileName?: string;
  fileType?: string;
  language?: string;
  options?: ValidationOptions;
  context?: ValidationContext;
}

export interface ValidationOptions {
  incremental?: boolean;
  severity?: 'error' | 'warning' | 'info' | 'all';
  rules?: string[];
  excludeRules?: string[];
  maxIssues?: number;
  timeout?: number;
}

export interface ValidationContext {
  projectId?: string;
  userId?: string;
  previousContent?: string;
  relatedFiles?: string[];
  workspaceRoot?: string;
  configuration?: Record<string, any>;
  privacyMode?: 'local-only' | 'third-party-allowed' | 'enterprise';
  preferences?: any;
  signal?: AbortSignal;
}

export interface ValidationResult {
  pluginId: string;
  pluginVersion: string;
  success: boolean;
  issues: ValidationIssue[];
  metrics?: ValidationMetrics;
  error?: string;
}

// Alternative result type that uses shared Issue type for validator classes
// Note: Issue type will be imported separately in validator.ts
export interface ValidatorResultType {
  issues: any[]; // Will be typed as Issue[] when imported
  metadata?: {
    validatorVersion?: string;
    executionTime: number;
    tokensUsed?: number;
    costEstimate?: number;
    error?: string;
  };
}

export interface ValidationIssue {
  line: number;
  column?: number;
  endLine?: number;
  endColumn?: number;
  severity: 'error' | 'warning' | 'info';
  message: string;
  rule?: string;
  category?: string;
  fix?: CodeFix;
  documentation?: string;
  confidence?: number;
}

export interface CodeFix {
  description: string;
  changes: Array<{
    range: {
      startLine: number;
      startColumn: number;
      endLine: number;
      endColumn: number;
    };
    newText: string;
  }>;
}

export interface ValidationMetrics {
  executionTime: number;
  issuesFound: number;
  filesProcessed?: number;
  linesAnalyzed?: number;
  memoryUsed?: number;
  cached?: boolean;
}

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  main: string;
  type: 'static' | 'ai' | 'hybrid' | 'custom';
  capabilities: ValidatorCapabilities;
  configuration?: PluginConfiguration;
  runtime?: PluginRuntime;
  hooks?: PluginHooks;
}

export interface PluginConfiguration {
  schema?: Record<string, any>;
  defaults?: Record<string, any>;
  required?: string[];
  ui?: {
    settings?: any[];
    commands?: any[];
  };
}

export interface PluginRuntime {
  engine?: 'node' | 'browser' | 'worker' | 'wasm';
  minVersion?: string;
  maxVersion?: string;
  platform?: string[];
  resources?: {
    memory?: number;
    cpu?: number;
  };
}

export interface PluginHooks {
  onLoad?: string;
  onUnload?: string;
  beforeValidation?: string;
  afterValidation?: string;
  onError?: string;
}

export interface ValidatorLifecycle {
  initialize(): Promise<void>;
  validate(input: ValidationInput): Promise<ValidationResult>;
  destroy(): Promise<void>;
}

// Note: PluginLoader and PluginRegistry are implemented as classes in separate files
// ./loader.ts and ./registry.ts respectively
