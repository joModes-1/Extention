/**
 * WorkspaceGraphManager - Persistent global graph for Villa AI
 *
 * Instead of per-file graphs, maintains ONE GLOBAL GRAPH across the workspace.
 * Supports:
 * - Incremental updates (only changed files)
 * - Cross-file edge detection (imports, calls)
 * - Affected subgraph extraction
 * - Memory persistence
 */
export interface GraphNode {
    id: string;
    kind: 'file' | 'function' | 'class' | 'variable' | 'import' | 'export' | 'cfg_node' | 'use';
    name?: string;
    filePath: string;
    range: {
        startLine: number;
        startCol: number;
        endLine: number;
        endCol: number;
    };
    isAsync?: boolean;
    exported?: boolean;
    metadata?: Record<string, any>;
}
export interface GraphEdge {
    id: string;
    kind: 'contains' | 'calls' | 'imports' | 'exports_to' | 'defines' | 'uses' | 'cfg' | 'dfg' | 'depends_on';
    from: string;
    to: string;
    filePath?: string;
    range?: {
        startLine: number;
        startCol: number;
        endLine: number;
        endCol: number;
    };
    metadata?: Record<string, any>;
}
export interface WorkspaceGraph {
    version: number;
    workspaceRoot: string;
    lastUpdated: Date;
    nodes: Map<string, GraphNode>;
    edges: Map<string, GraphEdge>;
    fileIndex: Map<string, Set<string>>;
    functionIndex: Map<string, string>;
    importIndex: Map<string, Set<string>>;
}
export declare class WorkspaceGraphManager {
    private graph;
    private changeHistory;
    constructor(workspaceRoot: string);
    /**
     * Build or update graph for a single file
     * If file already exists, removes old nodes/edges and rebuilds
     */
    updateFile(filePath: string, content: string): Promise<void>;
    /**
     * Remove all nodes/edges for a file
     * MAJOR FIX #18/#19/#20: Fix iteration-while-deleting pattern and add safety checks
     */
    removeFile(filePath: string): void;
    /**
     * Build graph for a single file
     * MAJOR FIX #18/#21: Add bounds checking for line counts
     */
    private buildFileGraph;
    private createFunctionNode;
    private createImportNode;
    private createVariableNode;
    private extractCalls;
    /**
     * Build cross-file edges (resolve imports and function calls)
     */
    private buildCrossFileEdges;
    /**
     * Get affected subgraph when a file changes
     * Returns all nodes/edges that need re-validation
     */
    getAffectedSubgraph(filePath: string): {
        nodes: GraphNode[];
        edges: GraphEdge[];
        impactedFiles: string[];
    };
    /**
     * Get full workspace graph
     */
    getGraph(): WorkspaceGraph;
    /**
     * Get graph summary for AI
     */
    getGraphSummary(): any;
    /**
     * Serialize graph to JSON
     */
    serialize(): string;
    /**
     * Deserialize from JSON
     */
    static deserialize(json: string): WorkspaceGraphManager;
    private getLineCount;
}
export declare function getWorkspaceGraphManager(workspaceRoot: string): WorkspaceGraphManager;
export declare function resetWorkspaceGraphManager(): void;
//# sourceMappingURL=WorkspaceGraphManager.d.ts.map