// MVP: AI Fix Engine removed - no direct file editing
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

export class AIReasoningService {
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
  /**
   * STUB (D-01): applies three hardcoded rules — no real AI model is called.
   * Rules 1 and 4 (graph-based) never fire because the graph is a placeholder.
   * Rule 3 (default 'fix') is effectively what the merger already does.
   * Implement this method properly when a real reasoning layer is added.
   */
  async reason(normalizedIssues: any[], graph: any): Promise<CuratedAction[]> {
    if (normalizedIssues.length === 0) return [];
    return this._applyHardcodedRules(normalizedIssues, graph);
  }

  private _applyHardcodedRules(normalizedIssues: any[], graph: any): CuratedAction[] {
    const curatedActions: CuratedAction[] = [];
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
