import { ValidatorCapabilities, ValidationInput, ValidatorResultType, ValidationContext } from './types';

// Temporary: Define shared types locally until workspace resolution is fixed
export enum ValidatorType {
  CODE = 'code',
  TEXT = 'text',
  DESIGN = 'design'
}

export enum ValidatorSource {
  ESLINT = 'eslint',
  FLAKE8 = 'flake8',
  SEMGREP = 'semgrep',
  AXE_CORE = 'axe-core',
  GPT4 = 'gpt-4',
  CLAUDE = 'claude-3',
  GEMINI = 'gemini-pro',
  LOCAL_GRAMMAR = 'local-grammar',
  CONTRAST = 'contrast-checker',
  CROSS_VALIDATOR = 'cross-validator'
}

export enum Severity {
  CRITICAL = 'critical',
  MAJOR = 'major',
  MINOR = 'minor',
  INFO = 'info'
}

export interface Range {
  startLine: number;
  startCol: number;
  endLine: number;
  endCol: number;
}

export interface Issue {
  id: string;
  type: ValidatorType;
  source: ValidatorSource;
  ruleId?: string;
  message: string;
  severity: Severity;
  confidence: number; // 0-1
  range: Range;
  suggestedFix?: any;
  docsUrl?: string;
  metadata?: Record<string, any>;
  tags?: string[];
}

// Re-export types with consistent naming for backward compatibility
export type ValidatorInput = ValidationInput;
export type ValidatorResult = ValidatorResultType;
export type ValidatorContext = ValidationContext;

export interface ValidatorManifest {
  name: string;
  version: string;
  type: ValidatorType;
  source: ValidatorSource;
  capabilities: ValidatorCapabilities;
  description?: string;
  author?: string;
  license?: string;
}

export abstract class Validator {
  abstract manifest: ValidatorManifest;

  abstract validate(
    input: ValidatorInput,
    context: ValidatorContext
  ): Promise<ValidatorResult>;

  async health(): Promise<{ ok: boolean; details?: any }> {
    return { ok: true };
  }

  get timeBudgetMs(): number {
    return 5000; // Default 5 seconds
  }

  get priority(): number {
    return 50; // Default medium priority
  }

  protected createIssue(partial: Partial<Issue>): Issue {
    return {
      id: this.generateId(),
      type: this.manifest.type,
      source: this.manifest.source,
      severity: partial.severity || Severity.INFO,
      confidence: partial.confidence || 0.5,
      message: partial.message || '',
      range: partial.range || { startLine: 1, startCol: 1, endLine: 1, endCol: 1 },
      ...partial
    } as Issue;
  }

  private generateId(): string {
    return `${this.manifest.name}-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  }
}

export interface ValidatorFactory<T extends Validator = Validator> {
  create(config?: any): T;
}

export class ValidatorRegistry {
  private validators = new Map<string, Validator>();
  private factories = new Map<string, ValidatorFactory>();

  register(validator: Validator): void {
    const key = `${validator.manifest.type}:${validator.manifest.name}`;
    this.validators.set(key, validator);
  }

  registerFactory(type: ValidatorType, name: string, factory: ValidatorFactory): void {
    const key = `${type}:${name}`;
    this.factories.set(key, factory);
  }

  get(type: ValidatorType, name: string): Validator | undefined {
    const key = `${type}:${name}`;
    return this.validators.get(key);
  }

  getByType(type: ValidatorType): Validator[] {
    return Array.from(this.validators.entries())
      .filter(([key]) => key.startsWith(`${type}:`))
      .map(([, validator]) => validator);
  }

  getAllValidators(): Validator[] {
    return Array.from(this.validators.values());
  }

  async createFromFactory(
    type: ValidatorType,
    name: string,
    config?: any
  ): Promise<Validator | undefined> {
    const key = `${type}:${name}`;
    const factory = this.factories.get(key);
    if (factory) {
      const validator = factory.create(config);
      this.register(validator);
      return validator;
    }
    return undefined;
  }
}
