import * as ts from 'typescript';
import * as path from 'path';
import { logger } from '../config/logger';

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
  range: { startLine: number; startCol: number; endLine: number; endCol: number };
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
  range?: { startLine: number; startCol: number; endLine: number; endCol: number };
  metadata?: Record<string, any>;
}

export interface WorkspaceGraph {
  version: number;
  workspaceRoot: string;
  lastUpdated: Date;
  nodes: Map<string, GraphNode>;
  edges: Map<string, GraphEdge>;
  fileIndex: Map<string, Set<string>>; // filePath -> nodeIds in that file
  functionIndex: Map<string, string>; // functionName -> nodeId
  importIndex: Map<string, Set<string>>; // filePath -> files it imports
}

export class WorkspaceGraphManager {
  private graph: WorkspaceGraph;
  private changeHistory: Array<{ timestamp: Date; filePath: string; changeType: 'added' | 'modified' | 'deleted' }>;

  constructor(workspaceRoot: string) {
    this.graph = {
      version: 1,
      workspaceRoot,
      lastUpdated: new Date(),
      nodes: new Map(),
      edges: new Map(),
      fileIndex: new Map(),
      functionIndex: new Map(),
      importIndex: new Map()
    };
    this.changeHistory = [];
  }

  /**
   * Build or update graph for a single file
   * If file already exists, removes old nodes/edges and rebuilds
   */
  async updateFile(filePath: string, content: string): Promise<void> {
    const normalizedPath = path.normalize(filePath);
    
    // Remove old nodes/edges for this file
    this.removeFile(normalizedPath);
    
    // Parse and build new graph
    const fileGraph = await this.buildFileGraph(normalizedPath, content);
    
    // Merge into global graph
    for (const [id, node] of fileGraph.nodes) {
      this.graph.nodes.set(id, node);
    }
    for (const [id, edge] of fileGraph.edges) {
      this.graph.edges.set(id, edge);
    }
    
    // Update indexes
    this.graph.fileIndex.set(normalizedPath, fileGraph.nodeIds);
    
    // MAJOR FIX #19: Properly await async operation (was missing await in original)
    await this.buildCrossFileEdges(normalizedPath, content);
    
    this.graph.lastUpdated = new Date();
    this.changeHistory.push({
      timestamp: new Date(),
      filePath: normalizedPath,
      changeType: 'modified'
    });
    
    logger.info('Workspace graph updated', {
      file: normalizedPath,
      totalNodes: this.graph.nodes.size,
      totalEdges: this.graph.edges.size
    });
  }

  /**
   * Remove all nodes/edges for a file
   * MAJOR FIX #18/#19/#20: Fix iteration-while-deleting pattern and add safety checks
   */
  removeFile(filePath: string): void {
    const normalizedPath = path.normalize(filePath);
    const nodeIds = this.graph.fileIndex.get(normalizedPath);
    
    if (!nodeIds) return;
    
    // MAJOR FIX #20: Collect edges to delete first to avoid iteration-while-deleting issues
    const edgesToDelete: string[] = [];
    for (const [edgeId, edge] of this.graph.edges) {
      if (nodeIds.has(edge.from) || nodeIds.has(edge.to)) {
        edgesToDelete.push(edgeId);
      }
    }
    // Now delete the collected edges
    for (const edgeId of edgesToDelete) {
      this.graph.edges.delete(edgeId);
    }
    
    // MAJOR FIX #20: Collect function index entries to delete first
    const functionIndexEntriesToDelete: string[] = [];
    for (const [name, id] of this.graph.functionIndex) {
      if (nodeIds.has(id)) {
        functionIndexEntriesToDelete.push(name);
      }
    }
    
    // Remove nodes and clean up function index
    for (const nodeId of nodeIds) {
      this.graph.nodes.delete(nodeId);
    }
    // Delete function index entries after iteration
    for (const name of functionIndexEntriesToDelete) {
      this.graph.functionIndex.delete(name);
    }
    
    // Clean up file index
    this.graph.fileIndex.delete(normalizedPath);
    this.graph.importIndex.delete(normalizedPath);
    
    logger.info('File removed from workspace graph', {
      file: normalizedPath,
      nodesRemoved: nodeIds.size
    });
  }

  /**
   * Build graph for a single file
   * MAJOR FIX #18/#21: Add bounds checking for line counts
   */
  private async buildFileGraph(filePath: string, content: string): Promise<{ nodes: Map<string, GraphNode>; edges: Map<string, GraphEdge>; nodeIds: Set<string> }> {
    const nodes = new Map<string, GraphNode>();
    const edges = new Map<string, GraphEdge>();
    const nodeIds = new Set<string>();
    
    // Helper to safely get line count with bounds checking
    const getLineCount = (text: string): number => {
      const lines = text.split('\n').length;
      return Math.max(1, lines); // Ensure at least 1 line
    };
    
    const sourceFile = ts.createSourceFile(
      filePath,
      content,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS
    );

    const fileNodeId = `file:${filePath}`;
    const fileNode: GraphNode = {
      id: fileNodeId,
      kind: 'file',
      name: path.basename(filePath),
      filePath,
      range: { startLine: 1, startCol: 1, endLine: this.getLineCount(sourceFile), endCol: 1 }
    };
    nodes.set(fileNodeId, fileNode);
    nodeIds.add(fileNodeId);

    // Extract functions, classes, variables
    const visit = (node: ts.Node) => {
      if (ts.isFunctionDeclaration(node) && node.name) {
        const fnNode = this.createFunctionNode(node, filePath, sourceFile);
        nodes.set(fnNode.id, fnNode);
        nodeIds.add(fnNode.id);
        
        // Add to function index
        this.graph.functionIndex.set(fnNode.name!, fnNode.id);
        
        // Contains edge
        edges.set(`${fileNodeId}->${fnNode.id}:contains`, {
          id: `${fileNodeId}->${fnNode.id}:contains`,
          kind: 'contains',
          from: fileNodeId,
          to: fnNode.id,
          filePath
        });
        
        // Extract calls within function
        this.extractCalls(node, fnNode.id, filePath, sourceFile, edges, nodes, nodeIds);
      }
      
      if (ts.isImportDeclaration(node)) {
        const importNode = this.createImportNode(node, filePath, sourceFile);
        nodes.set(importNode.id, importNode);
        nodeIds.add(importNode.id);
      }
      
      if (ts.isVariableStatement(node)) {
        for (const decl of node.declarationList.declarations) {
          if (ts.isIdentifier(decl.name)) {
            const varNode = this.createVariableNode(decl, filePath, sourceFile);
            nodes.set(varNode.id, varNode);
            nodeIds.add(varNode.id);
          }
        }
      }
      
      ts.forEachChild(node, visit);
    };
    
    visit(sourceFile);
    
    return { nodes, edges, nodeIds };
  }

  private createFunctionNode(node: ts.FunctionDeclaration, filePath: string, sourceFile: ts.SourceFile): GraphNode {
    const pos = sourceFile.getLineAndCharacterOfPosition(node.getStart());
    const endPos = sourceFile.getLineAndCharacterOfPosition(node.getEnd());
    const name = node.name!.text;
    
    return {
      id: `fn:${filePath}:${name}:${pos.line + 1}`,
      kind: 'function',
      name,
      filePath,
      isAsync: !!(node.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword)),
      exported: !!(ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Export),
      range: {
        startLine: pos.line + 1,
        startCol: pos.character + 1,
        endLine: endPos.line + 1,
        endCol: endPos.character + 1
      }
    };
  }

  private createImportNode(node: ts.ImportDeclaration, filePath: string, sourceFile: ts.SourceFile): GraphNode {
    const pos = sourceFile.getLineAndCharacterOfPosition(node.getStart());
    const moduleSpecifier = (node.moduleSpecifier as ts.StringLiteral).text;
    
    return {
      id: `import:${filePath}:${moduleSpecifier}:${pos.line + 1}`,
      kind: 'import',
      name: moduleSpecifier,
      filePath,
      range: {
        startLine: pos.line + 1,
        startCol: pos.character + 1,
        endLine: pos.line + 1,
        endCol: pos.character + 1
      },
      metadata: { moduleSpecifier }
    };
  }

  private createVariableNode(node: ts.VariableDeclaration, filePath: string, sourceFile: ts.SourceFile): GraphNode {
    const pos = sourceFile.getLineAndCharacterOfPosition(node.getStart());
    const name = (node.name as ts.Identifier).text;
    
    return {
      id: `var:${filePath}:${name}:${pos.line + 1}`,
      kind: 'variable',
      name,
      filePath,
      range: {
        startLine: pos.line + 1,
        startCol: pos.character + 1,
        endLine: pos.line + 1,
        endCol: pos.character + 1
      }
    };
  }

  private extractCalls(
    node: ts.Node,
    fnNodeId: string,
    filePath: string,
    sourceFile: ts.SourceFile,
    edges: Map<string, GraphEdge>,
    nodes: Map<string, GraphNode>,
    nodeIds: Set<string>
  ): void {
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n)) {
        let calleeName: string | null = null;
        
        if (ts.isIdentifier(n.expression)) {
          calleeName = n.expression.text;
        } else if (ts.isPropertyAccessExpression(n.expression)) {
          const obj = ts.isIdentifier(n.expression.expression) 
            ? n.expression.expression.text 
            : 'unknown';
          calleeName = `${obj}.${n.expression.name.text}`;
        }
        
        if (calleeName) {
          const pos = sourceFile.getLineAndCharacterOfPosition(n.getStart());
          const edgeId = `${fnNodeId}->${calleeName}:call:${pos.line + 1}`;
          
          edges.set(edgeId, {
            id: edgeId,
            kind: 'calls',
            from: fnNodeId,
            to: calleeName, // Will be resolved to actual function node later
            filePath,
            range: {
              startLine: pos.line + 1,
              startCol: pos.character + 1,
              endLine: pos.line + 1,
              endCol: pos.character + 1
            },
            metadata: { calleeName, needsResolution: true }
          });
        }
      }
      
      ts.forEachChild(n, visit);
    };
    
    visit(node);
  }

  /**
   * Build cross-file edges (resolve imports and function calls)
   */
  private async buildCrossFileEdges(filePath: string, content: string): Promise<void> {
    const sourceFile = ts.createSourceFile(
      filePath,
      content,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS
    );

    const imports = new Set<string>();
    
    const visit = (node: ts.Node) => {
      if (ts.isImportDeclaration(node)) {
        const moduleSpecifier = (node.moduleSpecifier as ts.StringLiteral).text;
        
        // Resolve relative imports
        if (moduleSpecifier.startsWith('.')) {
          const resolvedPath = path.resolve(path.dirname(filePath), moduleSpecifier);
          imports.add(resolvedPath);
          
          // Add import edge
          const importEdgeId = `import:${filePath}->${resolvedPath}`;
          this.graph.edges.set(importEdgeId, {
            id: importEdgeId,
            kind: 'imports',
            from: `file:${filePath}`,
            to: `file:${resolvedPath}`,
            filePath,
            metadata: { moduleSpecifier, resolvedPath }
          });
        }
      }
      
      ts.forEachChild(node, visit);
    };
    
    visit(sourceFile);
    this.graph.importIndex.set(filePath, imports);
  }

  /**
   * Get affected subgraph when a file changes
   * Returns all nodes/edges that need re-validation
   */
  getAffectedSubgraph(filePath: string): { nodes: GraphNode[]; edges: GraphEdge[]; impactedFiles: string[] } {
    const normalizedPath = path.normalize(filePath);
    const impactedFiles = new Set<string>([normalizedPath]);
    
    // Find files that import this file
    for (const [importerPath, imports] of this.graph.importIndex) {
      for (const importedPath of imports) {
        if (importedPath.includes(normalizedPath) || normalizedPath.includes(importedPath)) {
          impactedFiles.add(importerPath);
        }
      }
    }
    
    // Find functions that call functions in this file
    const fileNodeId = `file:${normalizedPath}`;
    const fileNodeIds = this.graph.fileIndex.get(normalizedPath) || new Set();
    
    for (const [edgeId, edge] of this.graph.edges) {
      if (edge.kind === 'calls' && edge.metadata?.needsResolution) {
        // Check if this call targets a function in our file
        for (const targetNodeId of fileNodeIds) {
          const targetNode = this.graph.nodes.get(targetNodeId);
          if (targetNode?.kind === 'function' && targetNode.name === edge.metadata?.calleeName) {
            // Found a call to this function - mark caller as impacted
            const callerFile = edge.filePath;
            if (callerFile) {
              impactedFiles.add(callerFile);
            }
          }
        }
      }
    }
    
    // Collect all nodes/edges from impacted files
    const nodes: GraphNode[] = [];
    const edges: GraphEdge[] = [];
    
    for (const impactedPath of impactedFiles) {
      const nodeIds = this.graph.fileIndex.get(impactedPath);
      if (nodeIds) {
        for (const nodeId of nodeIds) {
          const node = this.graph.nodes.get(nodeId);
          if (node) nodes.push(node);
        }
      }
      
      // Get edges for this file
      for (const [edgeId, edge] of this.graph.edges) {
        if (edge.filePath === impactedPath) {
          edges.push(edge);
        }
      }
    }
    
    logger.info('Affected subgraph computed', {
      changedFile: normalizedPath,
      impactedFiles: Array.from(impactedFiles),
      nodes: nodes.length,
      edges: edges.length
    });
    
    return { nodes, edges, impactedFiles: Array.from(impactedFiles) };
  }

  /**
   * Get full workspace graph
   */
  getGraph(): WorkspaceGraph {
    return this.graph;
  }

  /**
   * Get graph summary for AI
   */
  getGraphSummary(): any {
    const nodesByKind = new Map<string, number>();
    const edgesByKind = new Map<string, number>();
    
    for (const node of this.graph.nodes.values()) {
      nodesByKind.set(node.kind, (nodesByKind.get(node.kind) || 0) + 1);
    }
    
    for (const edge of this.graph.edges.values()) {
      edgesByKind.set(edge.kind, (edgesByKind.get(edge.kind) || 0) + 1);
    }
    
    return {
      version: this.graph.version,
      workspaceRoot: this.graph.workspaceRoot,
      lastUpdated: this.graph.lastUpdated,
      totalNodes: this.graph.nodes.size,
      totalEdges: this.graph.edges.size,
      totalFiles: this.graph.fileIndex.size,
      nodesByKind: Object.fromEntries(nodesByKind),
      edgesByKind: Object.fromEntries(edgesByKind),
      recentChanges: this.changeHistory.slice(-10)
    };
  }

  /**
   * Serialize graph to JSON
   */
  serialize(): string {
    const plainGraph = {
      ...this.graph,
      nodes: Array.from(this.graph.nodes.entries()),
      edges: Array.from(this.graph.edges.entries()),
      fileIndex: Array.from(this.graph.fileIndex.entries()).map(([k, v]) => [k, Array.from(v)]),
      functionIndex: Array.from(this.graph.functionIndex.entries()),
      importIndex: Array.from(this.graph.importIndex.entries()).map(([k, v]) => [k, Array.from(v)])
    };
    
    return JSON.stringify(plainGraph, null, 2);
  }

  /**
   * Deserialize from JSON
   */
  static deserialize(json: string): WorkspaceGraphManager {
    const plain = JSON.parse(json);
    const manager = new WorkspaceGraphManager(plain.workspaceRoot);
    
    manager.graph.version = plain.version;
    manager.graph.lastUpdated = new Date(plain.lastUpdated);
    manager.graph.nodes = new Map(plain.nodes);
    manager.graph.edges = new Map(plain.edges);
    manager.graph.fileIndex = new Map(plain.fileIndex.map(([k, v]: [string, string[]]) => [k, new Set(v)]));
    manager.graph.functionIndex = new Map(plain.functionIndex);
    manager.graph.importIndex = new Map(plain.importIndex.map(([k, v]: [string, string[]]) => [k, new Set(v)]));
    
    return manager;
  }

  private getLineCount(sourceFile: ts.SourceFile): number {
    let count = 1;
    for (let i = 0; i < sourceFile.text.length; i++) {
      if (sourceFile.text[i] === '\n') count++;
    }
    return count;
  }
}

// Per-workspace instance registry (C-08 / L-13).
// Previous code: a single module-level singleton that returned the first-created
// instance for ALL subsequent calls regardless of workspaceRoot. Multi-workspace
// and multi-user scenarios silently shared one graph.
const workspaceGraphInstances = new Map<string, WorkspaceGraphManager>();

export function getWorkspaceGraphManager(workspaceRoot: string): WorkspaceGraphManager {
  const resolved = workspaceRoot || process.cwd();
  if (!workspaceGraphInstances.has(resolved)) {
    workspaceGraphInstances.set(resolved, new WorkspaceGraphManager(resolved));
  }
  return workspaceGraphInstances.get(resolved)!;
}

export function resetWorkspaceGraphManager(workspaceRoot?: string): void {
  if (workspaceRoot) {
    workspaceGraphInstances.delete(workspaceRoot);
  } else {
    workspaceGraphInstances.clear();
  }
}
