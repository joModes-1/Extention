import { z } from 'zod';
export declare enum Severity {
    CRITICAL = "critical",
    MAJOR = "major",
    MINOR = "minor",
    INFO = "info"
}
export declare enum ValidatorType {
    CODE = "code",
    TEXT = "text",
    DESIGN = "design"
}
export declare enum ValidatorSource {
    ESLINT = "eslint",
    ESLINT_READY = "eslint-ready",
    FLAKE8 = "flake8",
    SEMGREP = "semgrep",
    AXE_CORE = "axe-core",
    GPT4 = "gpt-4",
    CLAUDE = "claude-3",
    GEMINI = "gemini-pro",
    GROQ_LLAMA = "groq-llama",
    GROQ_LLAMA_70B = "groq-llama-70b",
    GROQ_LLAMA_70B_ALT = "groq-llama-70b-alt",
    LOCAL_GRAMMAR = "local-grammar",
    CONTRAST = "contrast-checker",
    CROSS_VALIDATOR = "cross-validator"
}
export interface Range {
    startLine: number;
    startCol: number;
    endLine: number;
    endCol: number;
}
export interface SuggestedFix {
    description: string;
    replacement: string;
    range: Range;
}
export declare enum IssueType {
    BUG = "bug",
    SECURITY = "security",
    PERFORMANCE = "performance",
    STYLE = "style",
    QUALITY = "quality",
    CODE = "code",
    TEXT = "text",
    DESIGN = "design"
}
export interface Issue {
    id: string;
    type: IssueType | ValidatorType | string;
    source: ValidatorSource | string;
    ruleId?: string;
    message: string;
    severity: Severity;
    confidence: number;
    range: Range;
    suggestedFix?: SuggestedFix;
    docsUrl?: string;
    metadata?: Record<string, any>;
    tags?: string[];
}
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
export interface ValidationStats {
    cacheHit: boolean;
    latencyMs: number;
    validatorsRun: string[];
    aiCalls?: number;
    /** @deprecated use creditsUsed */
    costEstimate?: number;
    creditsUsed?: number;
    tokensUsed?: number;
    totalTokensUsed?: number;
    validatorId?: string;
    validatorName?: string;
    executionTime?: number;
    error?: string;
}
export interface ValidationResult {
    issues: Issue[];
    rawIssues?: Issue[];
    summary: ValidationSummary;
    stats: ValidationStats;
    meta?: {
        validatorVersion: string;
        rulesHash: string;
    };
    validationComplete?: boolean;
    layersCompleted?: string;
}
export declare const ValidationRequestSchema: z.ZodObject<{
    fileName: z.ZodOptional<z.ZodString>;
    fileType: z.ZodOptional<z.ZodEnum<["code", "text", "design"]>>;
    language: z.ZodOptional<z.ZodString>;
    content: z.ZodString;
    validationScope: z.ZodOptional<z.ZodEnum<["full_file", "selection"]>>;
    selectionRanges: z.ZodOptional<z.ZodArray<z.ZodObject<{
        start: z.ZodNumber;
        end: z.ZodNumber;
    }, "strip", z.ZodTypeAny, {
        start: number;
        end: number;
    }, {
        start: number;
        end: number;
    }>, "many">>;
    selectionLineRange: z.ZodOptional<z.ZodObject<{
        startLine: z.ZodNumber;
        endLine: z.ZodNumber;
    }, "strip", z.ZodTypeAny, {
        startLine: number;
        endLine: number;
    }, {
        startLine: number;
        endLine: number;
    }>>;
    preferences: z.ZodOptional<z.ZodObject<{
        privacyMode: z.ZodOptional<z.ZodEnum<["local-only", "third-party-allowed", "enterprise"]>>;
        styleGuide: z.ZodOptional<z.ZodString>;
        tone: z.ZodOptional<z.ZodString>;
        maxIssues: z.ZodOptional<z.ZodNumber>;
        severityFilter: z.ZodOptional<z.ZodArray<z.ZodEnum<["critical", "major", "minor", "info"]>, "many">>;
    }, "strip", z.ZodTypeAny, {
        privacyMode?: "local-only" | "third-party-allowed" | "enterprise" | undefined;
        styleGuide?: string | undefined;
        tone?: string | undefined;
        maxIssues?: number | undefined;
        severityFilter?: ("critical" | "major" | "minor" | "info")[] | undefined;
    }, {
        privacyMode?: "local-only" | "third-party-allowed" | "enterprise" | undefined;
        styleGuide?: string | undefined;
        tone?: string | undefined;
        maxIssues?: number | undefined;
        severityFilter?: ("critical" | "major" | "minor" | "info")[] | undefined;
    }>>;
}, "strip", z.ZodTypeAny, {
    content: string;
    fileName?: string | undefined;
    fileType?: "code" | "text" | "design" | undefined;
    language?: string | undefined;
    validationScope?: "full_file" | "selection" | undefined;
    selectionRanges?: {
        start: number;
        end: number;
    }[] | undefined;
    selectionLineRange?: {
        startLine: number;
        endLine: number;
    } | undefined;
    preferences?: {
        privacyMode?: "local-only" | "third-party-allowed" | "enterprise" | undefined;
        styleGuide?: string | undefined;
        tone?: string | undefined;
        maxIssues?: number | undefined;
        severityFilter?: ("critical" | "major" | "minor" | "info")[] | undefined;
    } | undefined;
}, {
    content: string;
    fileName?: string | undefined;
    fileType?: "code" | "text" | "design" | undefined;
    language?: string | undefined;
    validationScope?: "full_file" | "selection" | undefined;
    selectionRanges?: {
        start: number;
        end: number;
    }[] | undefined;
    selectionLineRange?: {
        startLine: number;
        endLine: number;
    } | undefined;
    preferences?: {
        privacyMode?: "local-only" | "third-party-allowed" | "enterprise" | undefined;
        styleGuide?: string | undefined;
        tone?: string | undefined;
        maxIssues?: number | undefined;
        severityFilter?: ("critical" | "major" | "minor" | "info")[] | undefined;
    } | undefined;
}>;
export type ValidationRequest = z.infer<typeof ValidationRequestSchema>;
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
export interface AsyncValidationResponse {
    jobId: string;
    status?: 'queued' | 'running' | 'completed' | 'failed';
    estimatedTime?: number;
}
export interface Feedback {
    validationId: string;
    issueId: string;
    accepted: boolean;
    rating?: number;
    comment?: string;
    timestamp: Date;
}
export declare enum WebSocketEvent {
    VALIDATION_STARTED = "validation.started",
    VALIDATION_PROGRESS = "validation.progress",
    VALIDATION_RESULT = "validation.result",
    ALERT_QUOTA = "alert.quota",
    BILLING_UPDATE = "billing.update"
}
export interface ValidationProgress {
    jobId: string;
    stage: 'queued' | 'running-local' | 'running-ai' | 'aggregating' | 'completed';
    percent: number;
    message?: string;
}
//# sourceMappingURL=validation.d.ts.map