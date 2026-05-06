/**
 * True Autonomous Reasoning Engine
 * Not file-bound. AI decides what to validate, when, and how deep.
 */
import { EventEmitter } from 'events';
interface Finding {
    message: string;
    severity: 'critical' | 'major' | 'minor' | 'info';
    confidence: number;
    location?: {
        file: string;
        line: number;
        col?: number;
    };
    rootCause?: string;
}
interface ExplorationContext {
    intent: string;
    entryPoint: string;
    workspaceRoot: string;
    hypothesis?: string;
}
export declare class TrueAutonomousEngine extends EventEmitter {
    private client;
    private nodes;
    private frontier;
    private maxDepth;
    private confidenceThreshold;
    private reasoningTrace;
    constructor(config?: {
        apiKey?: string;
        maxDepth?: number;
        confidenceThreshold?: number;
    });
    /**
     * Main entry: Start with an error location, AI explores freely
     * NOT bound to validate all files - AI decides what matters
     */
    investigate(context: ExplorationContext): Promise<{
        findings: Finding[];
        rootCause: string | null;
        confidence: number;
        reasoningTrace: string[];
        nodesExplored: number;
        validationStrategy: string;
    }>;
    /**
     * Create a reasoning node from a file path
     * AI can later decide to break this into function-level nodes
     */
    private createNodeFromPath;
    /**
     * AI decides which node to investigate next
     * NOT sequential file scanning - intelligent prioritization
     */
    private selectNextNode;
    /**
     * AI decides HOW to validate this node
     * 'skip' = Don't validate, just use for context
     * 'light' = Quick syntax/static check
     * 'deep' = Full AI analysis
     * 'none' = Not a code node (documentation, etc.)
     */
    private determineValidationStrategy;
    /**
     * Execute validation based on AI-chosen strategy
     */
    private validateNode;
    /**
     * AI discovers what to explore next based on current findings
     * NOT just following imports - intelligent reasoning about connections
     */
    private discoverConnections;
    /**
     * AI assesses how relevant a file is to the investigation
     */
    private assessRelevance;
    private extractImports;
    private calculateConfidence;
    private identifyRootCause;
    private hasSufficientEvidence;
    private summarizeStrategy;
}
export default TrueAutonomousEngine;
//# sourceMappingURL=trueAutonomousEngine.d.ts.map