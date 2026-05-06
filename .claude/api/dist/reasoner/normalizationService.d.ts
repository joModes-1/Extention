export declare class NormalizationService {
    constructor();
    buildProgramGraphSummary(programGraph: any): any;
    buildProgramGraphSlicesForIssues(programGraph: any, issues: any[], options?: any): any[];
    /**
     * Build line-range based slices to cover entire file from line 1 to last line.
     * This ensures the AI validators see ALL code, not just functions.
     * @param pg - The program graph
     * @param linesPerSlice - Number of lines per slice (default 30)
     * @returns Array of slices covering the entire file
     */
    buildLineRangeSlices(pg: any, linesPerSlice?: number): any[];
    /**
     * Build semantic compressed slices with actual code snippets.
     * This replaces raw graph data with meaningful semantic summaries.
     */
    buildSemanticSlices(pg: any, maxSlices?: number): any[];
    buildProgramGraphFromContent(content: string, fileName?: string, language?: string): Promise<any>;
    private inferScriptKind;
    private lineCount;
    private toRange;
    private makeStableId;
    private extractExportedNamesFromAst;
    private extractTopLevelFunction;
    private findFunctionAstForName;
    private buildCfgForBlock;
    private buildDfgForFunction;
    private extractCallAndAsyncEdges;
    private extractStateEdges;
    private calleeName;
    /**
     * Normalizes raw results from multiple validators and updates the project graph.
     * @param validatorResults - The raw output from the static analysis validators.
     * @returns A list of normalized issues and the updated project graph.
     */
    normalizeAndBuildGraph(validatorResults: any[]): Promise<{
        normalizedIssues: any[];
        graph: any;
    }>;
    private normalizeIssues;
    private updateProjectGraph;
}
//# sourceMappingURL=normalizationService.d.ts.map