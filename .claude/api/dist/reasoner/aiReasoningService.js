"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AIReasoningService = void 0;
class AIReasoningService {
    // MVP: Removed AIFixEngine dependency - no direct file editing
    constructor() {
        // No AI Fix Engine initialization in MVP
    }
    /**
     * The core of the "judge". It takes normalized issues and the project graph,
     * and produces a curated list of actions.
     * @param normalizedIssues - The consistent list of issues from the NormalizationService.
     * @param graph - The project knowledge graph.
     * @returns A promise that resolves to a list of curated actions.
     */
    async reason(normalizedIssues, graph) {
        console.log('🤖 [AI Reasoner] Starting semantic reasoning...');
        console.log(`   🧠 Analyzing ${normalizedIssues.length} issues with project graph context`);
        if (normalizedIssues.length === 0) {
            console.log('   ✅ No issues to reason about.');
            return [];
        }
        // In a real implementation, this is where you would make a call to a powerful AI model.
        // You would send the normalized issues and graph context in a carefully designed prompt.
        // For this example, we will simulate the AI's response.
        const simulatedAIResponse = this.simulateAIJudgement(normalizedIssues, graph);
        console.log(`   ✅ Reasoning complete. Produced ${simulatedAIResponse.length} curated actions.`);
        return simulatedAIResponse;
    }
    simulateAIJudgement(normalizedIssues, graph) {
        const curatedActions = [];
        const issuesById = new Map(normalizedIssues.map(issue => [issue.id, issue]));
        for (const issue of normalizedIssues) {
            // Rule 1: Conflict Resolution (ESLint vs. TypeScript)
            // If ESLint says a variable is unused, but the graph (from TypeScript) knows it's used as a type, suppress it.
            if (issue.engine === 'eslint' && issue.id.includes('no-unused-vars')) {
                const symbolInfo = graph?.symbols?.[issue.symbol];
                if (symbolInfo && symbolInfo.isTypeUsage) {
                    curatedActions.push({
                        action: 'suppress',
                        issueId: issue.id,
                        reason: `Suppressed ESLint rule '${issue.id}' because the TypeScript validator confirmed '${issue.symbol}' is used as a type.`,
                    });
                    continue; // Skip to the next issue
                }
            }
            // Rule 2: Prioritization (Architecture)
            // Treat all architectural issues from dependency-cruiser as critical fixes.
            if (issue.engine === 'dependency-cruiser-validator') {
                curatedActions.push({
                    action: 'fix',
                    issueId: issue.id,
                    reason: 'Architectural violations are high-priority and should be fixed.',
                    category: 'architecture',
                });
                continue;
            }
            // Default Rule: Approve fix for other issues
            curatedActions.push({
                action: 'fix',
                issueId: issue.id,
                reason: 'This issue was identified by a static analysis tool and is recommended for a fix.',
            });
        }
        // Rule 3: Generate New Insights
        // If the graph shows a direct DB call from an API route, generate a new, high-level warning.
        if (graph.hasDirectDbAccessFromApi) {
            curatedActions.push({
                action: 'warn',
                issueId: null, // This is a new issue, not from a static tool
                engine: 'AI-Reasoner',
                message: 'Architectural Suggestion: Consider adding a service layer to decouple API routes from the database.',
                reason: 'The project graph shows a direct database call from an API endpoint, which can lead to maintenance issues.',
                severity: 'minor',
                category: 'architecture',
            });
        }
        return curatedActions;
    }
}
exports.AIReasoningService = AIReasoningService;
//# sourceMappingURL=aiReasoningService.js.map