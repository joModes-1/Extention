import { EventEmitter } from 'events';
import { Issue, UserPlan } from '@ai-validator/shared/types';
export interface IntentContext {
    intent: string;
    workspaceRoot: string;
    entryHint?: string;
    maxFiles?: number;
    maxDepth?: number;
    confidenceThreshold?: number;
    userPlan?: UserPlan;
}
export interface FileNode {
    path: string;
    relativePath: string;
    content?: string;
    reasonForExploration: string;
    confidenceScore: number;
    explored: boolean;
    issuesFound: Issue[];
    relatedFiles: string[];
    semanticContext: string;
}
export interface ExplorationState {
    rootIntent: string;
    exploredFiles: Map<string, FileNode>;
    frontier: string[];
    findings: Issue[];
    confidence: number;
    shouldContinue: boolean;
    reasoningTrace: string[];
}
/**
 * Intent-Driven File Discovery
 * Uses AI reasoning to traverse codebase and find relevant files
 */
export declare class IntentDrivenDiscovery extends EventEmitter {
    private client?;
    private maxFiles;
    private maxDepth;
    private confidenceThreshold;
    constructor(config?: {
        apiKey?: string;
        maxFiles?: number;
        maxDepth?: number;
        confidenceThreshold?: number;
    });
    /**
     * Main entry: Given an intent, discover and validate relevant files autonomously
     */
    exploreAndValidate(intentContext: IntentContext): Promise<{
        findings: Issue[];
        exploredFiles: string[];
        confidence: number;
        reasoningTrace: string[];
        terminatedReason: 'found_issue' | 'confidence_threshold' | 'max_files' | 'no_relevant_files';
    }>;
    /**
     * Discover initial seed files based on intent
     */
    private discoverSeedFiles;
    /**
     * AI decides which files to start with based on intent
     */
    private aiDiscoverSeeds;
    /**
     * Scan for file patterns based on intent keywords
     */
    private scanForPatterns;
    /**
     * AI selects which file to explore next based on current state
     */
    private selectNextFile;
    /**
     * Explore a single file: read, analyze, find related files
     */
    private exploreFile;
    /**
     * AI analyzes a file: is it relevant? what issues? what related files?
     */
    private analyzeFile;
    /**
     * Check if exploration should terminate
     */
    private checkTermination;
    /**
     * Calculate final confidence in findings
     */
    private calculateFinalConfidence;
    private determineTerminationReason;
    /**
     * Extract keywords from intent for pattern matching
     */
    private extractKeywords;
    /**
     * Get directory summary for AI context
     */
    private getDirectorySummary;
}
export default IntentDrivenDiscovery;
//# sourceMappingURL=autonomousDiscovery.d.ts.map