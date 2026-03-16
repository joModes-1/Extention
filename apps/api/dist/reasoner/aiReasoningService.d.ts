export interface CuratedAction {
    action: 'fix' | 'warn' | 'suppress';
    issueId: string | null;
    reason: string;
    engine?: string;
    message?: string;
    severity?: string;
    category?: string;
    suggestedFix?: {
        description: string;
        code: string;
    };
}
export declare class AIReasoningService {
    constructor();
    /**
     * The core of the "judge". It takes normalized issues and the project graph,
     * and produces a curated list of actions.
     * @param normalizedIssues - The consistent list of issues from the NormalizationService.
     * @param graph - The project knowledge graph.
     * @returns A promise that resolves to a list of curated actions.
     */
    reason(normalizedIssues: any[], graph: any): Promise<CuratedAction[]>;
    private simulateAIJudgement;
}
//# sourceMappingURL=aiReasoningService.d.ts.map