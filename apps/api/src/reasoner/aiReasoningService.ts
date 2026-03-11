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
  async reason(normalizedIssues: unknown[], graph: unknown): Promise<CuratedAction[]> {
    return this.curateActions(normalizedIssues, graph);
  }

  private curateActions(normalizedIssues: unknown[], graph: unknown): CuratedAction[] {
    const curatedActions: CuratedAction[] = [];

    for (const issue of normalizedIssues) {
      if (!issue || typeof issue !== 'object') continue;
      const issueObj = issue as {
        id?: unknown;
        engine?: unknown;
        symbol?: unknown;
      };
      const id = typeof issueObj.id === 'string' ? issueObj.id : '';
      const engine = typeof issueObj.engine === 'string' ? issueObj.engine : '';
      const symbol = typeof issueObj.symbol === 'string' ? issueObj.symbol : null;

      // Rule 1: Conflict Resolution (ESLint vs. TypeScript)
      // If ESLint says a variable is unused, but the graph (from TypeScript) knows it's used as a type, suppress it.
      if (engine === 'eslint' && id.includes('no-unused-vars') && symbol) {
        const symbolInfo = (graph as { symbols?: Record<string, { isTypeUsage?: boolean }> } | null | undefined)?.symbols?.[symbol];
        if (symbolInfo && symbolInfo.isTypeUsage) {
          curatedActions.push({
            action: 'suppress',
            issueId: id,
            reason: `Suppressed ESLint rule '${id}' because the TypeScript validator confirmed '${symbol}' is used as a type.`
          });
          continue; // Skip to the next issue
        }
      }

      // Rule 2: Prioritization (Architecture)
      // Treat all architectural issues from dependency-cruiser as critical fixes.
      if (engine === 'dependency-cruiser-validator') {
        curatedActions.push({
          action: 'fix',
          issueId: id,
          reason: 'Architectural violations are high-priority and should be fixed.',
          category: 'architecture'
        });
        continue;
      }

      // Default Rule: Approve fix for other issues
      curatedActions.push({
        action: 'fix',
        issueId: id,
        reason: 'This issue was identified by a static analysis tool and is recommended for a fix.'
      });
    }

    // Rule 3: Generate New Insights
    // If the graph shows a direct DB call from an API route, generate a new, high-level warning.
    if ((graph as { hasDirectDbAccessFromApi?: boolean } | null | undefined)?.hasDirectDbAccessFromApi) {
      curatedActions.push({
        action: 'warn',
        issueId: null, // This is a new issue, not from a static tool
        engine: 'AI-Reasoner',
        message: 'Architectural Suggestion: Consider adding a service layer to decouple API routes from the database.',
        reason: 'The project graph shows a direct database call from an API endpoint, which can lead to maintenance issues.',
        severity: 'minor',
        category: 'architecture'
      });
    }

    return curatedActions;
  }
}
