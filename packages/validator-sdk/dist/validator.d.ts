import { ValidatorCapabilities, ValidationInput, ValidatorResultType, ValidationContext } from './types';
export declare enum ValidatorType {
    CODE = "code",
    TEXT = "text",
    DESIGN = "design"
}
export declare enum ValidatorSource {
    ESLINT = "eslint",
    FLAKE8 = "flake8",
    SEMGREP = "semgrep",
    AXE_CORE = "axe-core",
    GPT4 = "gpt-4",
    CLAUDE = "claude-3",
    GEMINI = "gemini-pro",
    LOCAL_GRAMMAR = "local-grammar",
    CONTRAST = "contrast-checker",
    CROSS_VALIDATOR = "cross-validator"
}
export declare enum Severity {
    CRITICAL = "critical",
    MAJOR = "major",
    MINOR = "minor",
    INFO = "info"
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
    confidence: number;
    range: Range;
    suggestedFix?: any;
    docsUrl?: string;
    metadata?: Record<string, any>;
    tags?: string[];
}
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
export declare abstract class Validator {
    abstract manifest: ValidatorManifest;
    abstract validate(input: ValidatorInput, context: ValidatorContext): Promise<ValidatorResult>;
    health(): Promise<{
        ok: boolean;
        details?: any;
    }>;
    get timeBudgetMs(): number;
    get priority(): number;
    protected createIssue(partial: Partial<Issue>): Issue;
    private generateId;
}
export interface ValidatorFactory<T extends Validator = Validator> {
    create(config?: any): T;
}
export declare class ValidatorRegistry {
    private validators;
    private factories;
    register(validator: Validator): void;
    registerFactory(type: ValidatorType, name: string, factory: ValidatorFactory): void;
    get(type: ValidatorType, name: string): Validator | undefined;
    getByType(type: ValidatorType): Validator[];
    getAllValidators(): Validator[];
    createFromFactory(type: ValidatorType, name: string, config?: any): Promise<Validator | undefined>;
}
//# sourceMappingURL=validator.d.ts.map