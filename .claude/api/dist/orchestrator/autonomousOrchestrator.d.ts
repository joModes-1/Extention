import { EventEmitter } from 'events';
import { ValidationResult, UserPlan } from '@ai-validator/shared/types';
export interface AutonomousValidationOptions {
    intent: string;
    workspaceRoot: string;
    entryHint?: string;
    userId: string;
    userPlan: UserPlan;
    preferences?: {
        maxFiles?: number;
        maxDepth?: number;
        confidenceThreshold?: number;
        privacyMode?: 'local-only' | 'third-party-allowed';
        maxIssues?: number;
    };
    skipCache?: boolean;
}
/**
 * Autonomous Validation Orchestrator
 * AI-driven validation that discovers files based on intent
 * No explicit fileList required - AI decides what to scan
 */
export declare class AutonomousOrchestrator extends EventEmitter {
    private discovery;
    private normalizationService;
    private aiReasoningService;
    constructor();
    /**
     * Run autonomous validation based on intent
     * The AI will discover files, reason about them, and decide when to stop
     */
    validate(options: AutonomousValidationOptions): Promise<ValidationResult>;
    /**
     * Load file contents for discovered files
     */
    private loadFiles;
    /**
     * Run traditional validators on discovered files
     */
    private runValidationOnFiles;
    /**
     * Deduplicate issues based on message and location
     */
    private deduplicateIssues;
    /**
     * Filter issues by priority
     */
    private filterIssuesByPriority;
    /**
     * Generate validation summary
     */
    private generateSummary;
    /**
     * Detect language from file path
     */
    private detectLanguage;
    /**
     * Get validator names for stats
     */
    private getValidatorNames;
    /**
     * Estimate cost based on files explored
     */
    private calculateCostEstimate;
    /**
     * Estimate tokens used
     */
    private estimateTokensUsed;
}
export declare const autonomousOrchestrator: AutonomousOrchestrator;
export default AutonomousOrchestrator;
//# sourceMappingURL=autonomousOrchestrator.d.ts.map