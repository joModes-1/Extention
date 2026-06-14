/**
 * Test script to build workspace graph for apps/api directory
 * Run with: node test-workspace-graph.js
 * 
 * This scans all TypeScript files in apps/api and builds a global workspace graph
 * showing:
 * - All files discovered
 * - Nodes (functions, imports, variables) per file
 * - Cross-file edges (imports, calls between files)
 * - Global graph summary
 * 
 * Logs are written to: test-workspace-graph.log
 * NO AI is called - this is purely local graph construction
 */

const fs = require('fs/promises');
const path = require('path');
const ts = require('typescript');

// Log file path
const LOG_FILE = 'test-workspace-graph.log';

async function writeLog(level, message, data = {}) {
  const timestamp = new Date().toISOString();
  const logEntry = `[${timestamp}] [${level.toUpperCase()}] ${message}`;
  const dataStr = Object.keys(data).length > 0 ? '\n' + JSON.stringify(data, null, 2) : '';
  const fullLine = logEntry + dataStr + '\n';
  
  // Write to file
  await fs.appendFile(LOG_FILE, fullLine);
  
  // Also print to console
  console.log(logEntry, Object.keys(data).length > 0 ? data : '');
}

// Simulated WorkspaceGraphManager (same logic as in WorkspaceGraphManager.ts)
class TestWorkspaceGraphManager {
  constructor(workspaceRoot) {
    this.workspaceRoot = workspaceRoot;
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
    // Clear log file at start
    fs.writeFile(LOG_FILE, '').catch(() => {});
  }

  async log(level, message, data = {}) {
    await writeLog(level, message, data);
  }

  async updateFile(filePath, content) {
    const normalizedPath = path.normalize(filePath);
    
    // Remove old nodes/edges for this file
    this.removeFile(normalizedPath);
    
    this.log('info', `Building graph for: ${path.basename(normalizedPath)}`);
    
    // Parse and build new graph
    const fileGraph = this.buildFileGraph(normalizedPath, content);
    
    // Merge into global graph
    for (const [id, node] of fileGraph.nodes) {
      this.graph.nodes.set(id, node);
    }
    for (const [id, edge] of fileGraph.edges) {
      this.graph.edges.set(id, edge);
    }
    
    // Update indexes
    this.graph.fileIndex.set(normalizedPath, fileGraph.nodeIds);
    
    // Build cross-file edges
    this.buildCrossFileEdges(normalizedPath, content);
    
    this.graph.lastUpdated = new Date();
    
    this.log('success', `Graph updated`, {
      file: path.basename(normalizedPath),
      nodesAdded: fileGraph.nodeIds.size,
      totalNodes: this.graph.nodes.size,
      totalEdges: this.graph.edges.size
    });
  }

  removeFile(filePath) {
    const normalizedPath = path.normalize(filePath);
    const nodeIds = this.graph.fileIndex.get(normalizedPath);
    
    if (!nodeIds) return;
    
    // Remove all edges connected to these nodes
    let edgesRemoved = 0;
    for (const [edgeId, edge] of this.graph.edges) {
      if (nodeIds.has(edge.from) || nodeIds.has(edge.to)) {
        this.graph.edges.delete(edgeId);
        edgesRemoved++;
      }
    }
    
    // Remove nodes
    for (const nodeId of nodeIds) {
      this.graph.nodes.delete(nodeId);
    }
    
    // Clean up file index
    this.graph.fileIndex.delete(normalizedPath);
    this.graph.importIndex.delete(normalizedPath);
    
    this.log('debug', `Removed file from graph`, {
      file: path.basename(normalizedPath),
      nodesRemoved: nodeIds.size,
      edgesRemoved
    });
  }

  buildFileGraph(filePath, content) {
    const nodes = new Map();
    const edges = new Map();
    const nodeIds = new Set();
    
    const sourceFile = ts.createSourceFile(
      filePath,
      content,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS
    );

    const fileNodeId = `file:${filePath}`;
    const lineCount = this.getLineCount(sourceFile);
    
    const fileNode = {
      id: fileNodeId,
      kind: 'file',
      name: path.basename(filePath),
      filePath,
      range: { startLine: 1, startCol: 1, endLine: lineCount, endCol: 1 }
    };
    nodes.set(fileNodeId, fileNode);
    nodeIds.add(fileNodeId);

    let functionCount = 0;
    let importCount = 0;
    let variableCount = 0;

    const visit = (node) => {
      if (ts.isFunctionDeclaration(node) && node.name) {
        functionCount++;
        const fnNode = this.createFunctionNode(node, filePath, sourceFile);
        nodes.set(fnNode.id, fnNode);
        nodeIds.add(fnNode.id);
        
        this.graph.functionIndex.set(fnNode.name, fnNode.id);
        
        edges.set(`${fileNodeId}->${fnNode.id}:contains`, {
          id: `${fileNodeId}->${fnNode.id}:contains`,
          kind: 'contains',
          from: fileNodeId,
          to: fnNode.id,
          filePath
        });
        
        this.extractCalls(node, fnNode.id, filePath, sourceFile, edges, nodes, nodeIds);
      }
      
      if (ts.isImportDeclaration(node)) {
        importCount++;
        const importNode = this.createImportNode(node, filePath, sourceFile);
        nodes.set(importNode.id, importNode);
        nodeIds.add(importNode.id);
      }
      
      if (ts.isVariableStatement(node)) {
        for (const decl of node.declarationList.declarations) {
          if (ts.isIdentifier(decl.name)) {
            variableCount++;
            const varNode = this.createVariableNode(decl, filePath, sourceFile);
            nodes.set(varNode.id, varNode);
            nodeIds.add(varNode.id);
          }
        }
      }
      
      ts.forEachChild(node, visit);
    };
    
    visit(sourceFile);
    
    this.log('debug', `File graph built`, {
      functions: functionCount,
      imports: importCount,
      variables: variableCount
    });
    
    return { nodes, edges, nodeIds };
  }

  createFunctionNode(node, filePath, sourceFile) {
    const pos = sourceFile.getLineAndCharacterOfPosition(node.getStart());
    const endPos = sourceFile.getLineAndCharacterOfPosition(node.getEnd());
    const name = node.name.text;
    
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

  createImportNode(node, filePath, sourceFile) {
    const pos = sourceFile.getLineAndCharacterOfPosition(node.getStart());
    const moduleSpecifierNode = node.moduleSpecifier;
    const moduleSpecifier = ts.isStringLiteral(moduleSpecifierNode) ? moduleSpecifierNode.text : 'unknown';
    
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

  createVariableNode(node, filePath, sourceFile) {
    const pos = sourceFile.getLineAndCharacterOfPosition(node.getStart());
    const name = node.name.text;
    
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

  extractCalls(node, fnNodeId, filePath, sourceFile, edges, nodes, nodeIds) {
    let callCount = 0;
    
    const visit = (n) => {
      if (ts.isCallExpression(n)) {
        callCount++;
        let calleeName = null;
        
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
            to: calleeName,
            filePath,
            range: {
              startLine: pos.line + 1,
              startCol: pos.character + 1,
              endLine: pos.line + 1,
              endCol: pos.character + 1
            },
            metadata: { calleeName }
          });
        }
      }
      
      ts.forEachChild(n, visit);
    };
    
    visit(node);
    
    if (callCount > 0) {
      this.log('debug', `Extracted ${callCount} function calls`);
    }
  }

  buildCrossFileEdges(filePath, content) {
    const sourceFile = ts.createSourceFile(
      filePath,
      content,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS
    );

    const imports = new Set();
    let crossFileCount = 0;
    
    const visit = (node) => {
      if (ts.isImportDeclaration(node)) {
        const moduleSpecifierNode = node.moduleSpecifier;
        if (ts.isStringLiteral(moduleSpecifierNode)) {
          const moduleSpecifier = moduleSpecifierNode.text;
          
          // Only count relative imports (cross-file)
          if (moduleSpecifier.startsWith('.')) {
            crossFileCount++;
            const resolvedPath = path.resolve(path.dirname(filePath), moduleSpecifier);
            imports.add(resolvedPath);
            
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
      }
      
      ts.forEachChild(node, visit);
    };
    
    visit(sourceFile);
    this.graph.importIndex.set(filePath, imports);
    
    if (crossFileCount > 0) {
      this.log('info', `Found ${crossFileCount} cross-file imports`);
    }
  }

  getGraphSummary() {
    const nodesByKind = new Map();
    const edgesByKind = new Map();
    
    for (const node of this.graph.nodes.values()) {
      nodesByKind.set(node.kind, (nodesByKind.get(node.kind) || 0) + 1);
    }
    
    for (const edge of this.graph.edges.values()) {
      edgesByKind.set(edge.kind, (edgesByKind.get(edge.kind) || 0) + 1);
    }
    
    return {
      version: this.graph.version,
      workspaceRoot: this.graph.workspaceRoot,
      totalNodes: this.graph.nodes.size,
      totalEdges: this.graph.edges.size,
      totalFiles: this.graph.fileIndex.size,
      nodesByKind: Object.fromEntries(nodesByKind),
      edgesByKind: Object.fromEntries(edgesByKind)
    };
  }

  getCrossFileDependencies() {
    const deps = [];
    for (const [filePath, imports] of this.graph.importIndex) {
      if (imports.size > 0) {
        deps.push({
          file: path.basename(filePath),
          imports: Array.from(imports).map(p => path.basename(p))
        });
      }
    }
    return deps;
  }

  getLineCount(sourceFile) {
    let count = 1;
    for (let i = 0; i < sourceFile.text.length; i++) {
      if (sourceFile.text[i] === '\n') count++;
    }
    return count;
  }
}

async function findTypeScriptFiles(dir) {
  const files = [];
  
  async function scan(currentDir) {
    const entries = await fs.readdir(currentDir, { withFileTypes: true });
    
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      
      if (entry.isDirectory() && entry.name !== 'node_modules' && entry.name !== 'dist') {
        await scan(fullPath);
      } else if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx'))) {
        files.push(fullPath);
      }
    }
  }
  
  await scan(dir);
  return files;
}

async function main() {
  const workspaceRoot = path.join(__dirname, 'apps', 'api');
  
  // Clear log file at start
  await fs.writeFile(LOG_FILE, `Workspace Graph Builder Log\nGenerated: ${new Date().toISOString()}\n\n`);
  
  console.log('='.repeat(70));
  console.log('WORKSPACE GRAPH BUILDER - apps/api');
  console.log('='.repeat(70));
  console.log(`\nWorkspace: ${workspaceRoot}`);
  console.log(`Logs written to: ${LOG_FILE}\n`);

  const graphManager = new TestWorkspaceGraphManager(workspaceRoot);
  
  // Find all TypeScript files
  console.log('🔍 Scanning for TypeScript files...\n');
  const tsFiles = await findTypeScriptFiles(workspaceRoot);
  
  console.log(`📁 Found ${tsFiles.length} TypeScript files:\n`);
  tsFiles.forEach((file, i) => {
    console.log(`  ${i + 1}. ${path.relative(workspaceRoot, file)}`);
  });
  
  console.log('\n' + '='.repeat(70));
  console.log('BUILDING GLOBAL WORKSPACE GRAPH...');
  console.log('='.repeat(70) + '\n');
  
  // Build graph for each file
  let processed = 0;
  let errors = 0;
  
  for (const filePath of tsFiles) {
    try {
      const content = await fs.readFile(filePath, 'utf-8');
      await graphManager.updateFile(filePath, content);
      processed++;
    } catch (err) {
      errors++;
      console.error(`❌ Error processing ${path.basename(filePath)}:`, err.message);
    }
  }
  
  // Print final summary
  const summary = graphManager.getGraphSummary();
  
  console.log('\n' + '='.repeat(70));
  console.log('📊 FINAL WORKSPACE GRAPH SUMMARY');
  console.log('='.repeat(70));
  console.log(`\nFiles Processed: ${processed}/${tsFiles.length} (${errors} errors)`);
  console.log(`Total Nodes: ${summary.totalNodes}`);
  console.log(`Total Edges: ${summary.totalEdges}`);
  console.log(`\nNodes by Kind:`);
  Object.entries(summary.nodesByKind).forEach(([kind, count]) => {
    console.log(`  - ${kind}: ${count}`);
  });
  console.log(`\nEdges by Kind:`);
  Object.entries(summary.edgesByKind).forEach(([kind, count]) => {
    console.log(`  - ${kind}: ${count}`);
  });
  
  // Cross-file dependencies
  const crossFileDeps = graphManager.getCrossFileDependencies();
  console.log('\n' + '='.repeat(70));
  console.log('🔗 CROSS-FILE DEPENDENCIES');
  console.log('='.repeat(70));
  if (crossFileDeps.length === 0) {
    console.log('\nNo cross-file imports found (all imports are external packages).');
  } else {
    crossFileDeps.forEach(({ file, imports }) => {
      console.log(`\n${file} imports:`);
      imports.forEach(imp => console.log(`  -> ${imp}`));
    });
  }
  
  // Show all functions across workspace
  console.log('\n' + '='.repeat(70));
  console.log('🔧 ALL FUNCTIONS IN WORKSPACE');
  console.log('='.repeat(70));
  const functions = Array.from(graphManager.graph.nodes.values()).filter(n => n.kind === 'function');
  console.log(`\nTotal Functions: ${functions.length}\n`);
  
  // Group by file
  const funcsByFile = new Map();
  functions.forEach(fn => {
    const fileName = path.basename(fn.filePath);
    if (!funcsByFile.has(fileName)) funcsByFile.set(fileName, []);
    funcsByFile.get(fileName).push(fn);
  });
  
  funcsByFile.forEach((funcs, fileName) => {
    console.log(`\n${fileName}:`);
    funcs.forEach(fn => {
      const async = fn.isAsync ? ' [async]' : '';
      const exported = fn.exported ? ' [exported]' : '';
      console.log(`  - ${fn.name}${async}${exported} (L${fn.range.startLine})`);
    });
  });
  
  // Show function call graph
  console.log('\n' + '='.repeat(70));
  console.log('📞 FUNCTION CALL GRAPH');
  console.log('='.repeat(70));
  const callEdges = Array.from(graphManager.graph.edges.values()).filter(e => e.kind === 'calls');
  console.log(`\nTotal Calls: ${callEdges.length}\n`);
  
  // Group by caller
  const callsByFunction = new Map();
  callEdges.forEach(edge => {
    const callerNode = graphManager.graph.nodes.get(edge.from);
    if (callerNode && callerNode.kind === 'function') {
      if (!callsByFunction.has(callerNode.name)) {
        callsByFunction.set(callerNode.name, []);
      }
      callsByFunction.get(callerNode.name).push(edge.metadata?.calleeName || edge.to);
    }
  });
  
  callsByFunction.forEach((calls, funcName) => {
    console.log(`${funcName} calls:`);
    calls.forEach(callee => console.log(`  -> ${callee}`));
  });
  
  console.log('\n' + '='.repeat(70));
  console.log('✅ Graph building complete!');
  console.log('='.repeat(70));
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
