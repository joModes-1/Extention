/**
 * Test script to visualize program graph building
 * Run with: node test-graph.js
 * 
 * This builds a project graph from TypeScript code and shows:
 * - Nodes (functions, CFG nodes, DFG nodes)
 * - Edges (contains, cfg, dfg, call, await, state)
 * - Graph statistics
 * 
 * NO AI is called - this is purely local graph construction
 */

const ts = require('typescript');

// Simulated NormalizationService for graph building
class GraphBuilder {
  constructor() {}

  async buildProgramGraphFromContent(content, fileName = 'file.ts', language = 'typescript') {
    const text = String(content ?? '');
    
    const sourceFile = ts.createSourceFile(
      fileName,
      text,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS
    );

    const nodes = [];
    const edges = [];

    // Create file node
    const fileNodeId = `file:${fileName}:1:1-1:1`;
    const lineCount = this.getLineCount(sourceFile);
    nodes.push({
      id: fileNodeId,
      kind: 'file',
      fileName,
      language,
      range: { startLine: 1, startCol: 1, endLine: lineCount, endCol: 1 }
    });

    const functionByName = new Map();
    const globalDecls = new Set();

    // Extract top-level functions
    for (const stmt of sourceFile.statements) {
      const fnInfo = this.extractFunctionInfo(stmt, sourceFile);
      if (fnInfo) {
        const fnId = `fn:${fnInfo.name}:${fnInfo.range.startLine}:${fnInfo.range.startCol}-${fnInfo.range.endLine}:${fnInfo.range.endCol}`;
        const fnNode = {
          id: fnId,
          kind: 'function',
          name: fnInfo.name,
          isAsync: fnInfo.isAsync,
          exported: fnInfo.exported,
          range: fnInfo.range
        };
        nodes.push(fnNode);
        edges.push({ id: `${fileNodeId}->${fnId}:contains`, kind: 'contains', from: fileNodeId, to: fnId });
        functionByName.set(fnInfo.name, fnNode);

        // Build CFG for function
        const cfg = this.buildCFG(stmt, sourceFile, fnId);
        nodes.push(...cfg.nodes);
        edges.push(...cfg.edges);

        // Build DFG for function
        const dfg = this.buildDFG(stmt, sourceFile, fnId);
        nodes.push(...dfg.nodes);
        edges.push(...dfg.edges);

        // Extract calls
        const calls = this.extractCalls(stmt, sourceFile, fnId, functionByName);
        edges.push(...calls);
      }
    }

    return {
      version: 2,
      kind: 'program_graph',
      fileName,
      language,
      lineCount,
      nodes,
      edges,
      stats: {
        totalNodes: nodes.length,
        totalEdges: edges.length,
        functionCount: functionByName.size,
        edgeKinds: [...new Set(edges.map(e => e.kind))]
      }
    };
  }

  getLineCount(sourceFile) {
    let count = 1;
    for (let i = 0; i < sourceFile.text.length; i++) {
      if (sourceFile.text[i] === '\n') count++;
    }
    return count;
  }

  extractFunctionInfo(stmt, sourceFile) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name) {
      const pos = sourceFile.getLineAndCharacterOfPosition(stmt.getStart());
      const endPos = sourceFile.getLineAndCharacterOfPosition(stmt.getEnd());
      return {
        name: stmt.name.text,
        isAsync: !!(stmt.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword)),
        exported: !!(ts.getCombinedModifierFlags(stmt) & ts.ModifierFlags.Export),
        range: {
          startLine: pos.line + 1,
          startCol: pos.character + 1,
          endLine: endPos.line + 1,
          endCol: endPos.character + 1
        }
      };
    }
    return null;
  }

  buildCFG(stmt, sourceFile, fnId) {
    const nodes = [];
    const edges = [];
    let nodeCounter = 0;

    const visit = (node, parentId = null) => {
      if (ts.isIfStatement(node)) {
        const nodeId = `${fnId}:if:${++nodeCounter}`;
        const pos = sourceFile.getLineAndCharacterOfPosition(node.getStart());
        nodes.push({
          id: nodeId,
          kind: 'cfg_node',
          cfgType: 'if',
          range: { startLine: pos.line + 1, startCol: pos.character + 1, endLine: pos.line + 1, endCol: pos.character + 1 }
        });
        if (parentId) {
          edges.push({ id: `${parentId}->${nodeId}:cfg`, kind: 'cfg', from: parentId, to: nodeId, cfgType: 'next' });
        }
        
        // True branch
        const trueId = `${nodeId}:true`;
        edges.push({ id: `${nodeId}->${trueId}:cfg`, kind: 'cfg', from: nodeId, to: trueId, cfgType: 'true' });
        
        // False branch (if else exists)
        if (node.elseStatement) {
          const falseId = `${nodeId}:false`;
          edges.push({ id: `${nodeId}->${falseId}:cfg`, kind: 'cfg', from: nodeId, to: falseId, cfgType: 'false' });
        }
        
        ts.forEachChild(node, child => visit(child, nodeId));
      } else if (ts.isForStatement(node) || ts.isWhileStatement(node) || ts.isForOfStatement(node)) {
        const nodeId = `${fnId}:loop:${++nodeCounter}`;
        const pos = sourceFile.getLineAndCharacterOfPosition(node.getStart());
        nodes.push({
          id: nodeId,
          kind: 'cfg_node',
          cfgType: 'loop',
          range: { startLine: pos.line + 1, startCol: pos.character + 1, endLine: pos.line + 1, endCol: pos.character + 1 }
        });
        if (parentId) {
          edges.push({ id: `${parentId}->${nodeId}:cfg`, kind: 'cfg', from: parentId, to: nodeId, cfgType: 'next' });
        }
        // Back edge for loop
        edges.push({ id: `${nodeId}->${nodeId}:back`, kind: 'cfg', from: nodeId, to: nodeId, cfgType: 'back' });
        
        ts.forEachChild(node, child => visit(child, nodeId));
      } else {
        ts.forEachChild(node, child => visit(child, parentId));
      }
    };

    if (stmt.body && ts.isBlock(stmt.body)) {
      for (const s of stmt.body.statements) {
        visit(s, fnId);
      }
    }

    return { nodes, edges };
  }

  buildDFG(stmt, sourceFile, fnId) {
    const nodes = [];
    const edges = [];
    let varCounter = 0;

    const visit = (node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
        const varId = `${fnId}:var:${node.name.text}:${++varCounter}`;
        const pos = sourceFile.getLineAndCharacterOfPosition(node.getStart());
        nodes.push({
          id: varId,
          kind: 'variable',
          name: node.name.text,
          range: { startLine: pos.line + 1, startCol: pos.character + 1, endLine: pos.line + 1, endCol: pos.character + 1 }
        });
        edges.push({ id: `${fnId}->${varId}:defines`, kind: 'defines', from: fnId, to: varId });
      } else if (ts.isIdentifier(node)) {
        // Use of a variable
        const useId = `${fnId}:use:${node.text}:${++varCounter}`;
        const pos = sourceFile.getLineAndCharacterOfPosition(node.getStart());
        nodes.push({
          id: useId,
          kind: 'use',
          name: node.text,
          range: { startLine: pos.line + 1, startCol: pos.character + 1, endLine: pos.line + 1, endCol: pos.character + 1 }
        });
        edges.push({ id: `${fnId}->${useId}:uses`, kind: 'uses', from: fnId, to: useId });
      }
      ts.forEachChild(node, visit);
    };

    if (stmt.body) {
      visit(stmt.body);
    }

    return { nodes, edges };
  }

  extractCalls(stmt, sourceFile, fnId, functionByName) {
    const edges = [];

    const visit = (node) => {
      if (ts.isCallExpression(node)) {
        let calleeName = null;
        if (ts.isIdentifier(node.expression)) {
          calleeName = node.expression.text;
        } else if (ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression)) {
          calleeName = `${node.expression.expression.text}.${node.expression.name.text}`;
        }
        
        if (calleeName) {
          const pos = sourceFile.getLineAndCharacterOfPosition(node.getStart());
          edges.push({
            id: `${fnId}->${calleeName}:call`,
            kind: 'call',
            from: fnId,
            to: calleeName,
            range: { startLine: pos.line + 1, startCol: pos.character + 1, endLine: pos.line + 1, endCol: pos.character + 1 }
          });
        }
      } else if (ts.isAwaitExpression(node)) {
        const pos = sourceFile.getLineAndCharacterOfPosition(node.getStart());
        edges.push({
          id: `${fnId}->await:${pos.line}`,
          kind: 'await',
          from: fnId,
          to: 'async_call',
          range: { startLine: pos.line + 1, startCol: pos.character + 1, endLine: pos.line + 1, endCol: pos.character + 1 }
        });
      }
      ts.forEachChild(node, visit);
    };

    if (stmt.body) {
      visit(stmt.body);
    }

    return edges;
  }
}

// Test code sample
const testCode = `
export function processUser(user, cache) {
  if (!user) {
    return null;
  }
  
  let result = cache.get(user.id);
  if (!result) {
    result = computeUserData(user);
    cache.set(user.id, result);
  }
  
  return result;
}

function computeUserData(user) {
  const data = { name: user.name, age: user.age };
  return transform(data);
}

async function transform(data) {
  await validate(data);
  return { ...data, processed: true };
}
`;

async function main() {
  console.log('='.repeat(60));
  console.log('Program Graph Builder Test');
  console.log('='.repeat(60));
  console.log('\nBuilding graph for sample code...\n');

  const builder = new GraphBuilder();
  const graph = await builder.buildProgramGraphFromContent(testCode, 'sample.ts', 'typescript');

  // Print graph statistics
  console.log('📊 GRAPH STATISTICS');
  console.log('-'.repeat(40));
  console.log(`File: ${graph.fileName}`);
  console.log(`Language: ${graph.language}`);
  console.log(`Lines: ${graph.lineCount}`);
  console.log(`Total Nodes: ${graph.stats.totalNodes}`);
  console.log(`Total Edges: ${graph.stats.totalEdges}`);
  console.log(`Functions: ${graph.stats.functionCount}`);
  console.log(`\nEdge Types: ${graph.stats.edgeKinds.join(', ')}`);

  // Print all nodes
  console.log('\n\n📦 NODES');
  console.log('-'.repeat(40));
  graph.nodes.forEach((node, i) => {
    const range = `[L${node.range.startLine}:${node.range.startCol}]`;
    let extra = '';
    if (node.isAsync) extra += ' [async]';
    if (node.exported) extra += ' [exported]';
    if (node.name) extra += ` name="${node.name}"`;
    console.log(`${i + 1}. ${node.kind}: ${node.id} ${range}${extra}`);
  });

  // Print all edges
  console.log('\n\n🔗 EDGES');
  console.log('-'.repeat(40));
  const edgesByKind = {};
  graph.edges.forEach(edge => {
    if (!edgesByKind[edge.kind]) edgesByKind[edge.kind] = [];
    edgesByKind[edge.kind].push(edge);
  });

  Object.entries(edgesByKind).forEach(([kind, edges]) => {
    console.log(`\n${kind.toUpperCase()} (${edges.length} edges):`);
    edges.slice(0, 5).forEach((edge, i) => {
      let extra = edge.cfgType ? ` [${edge.cfgType}]` : '';
      console.log(`  ${i + 1}. ${edge.from} -> ${edge.to}${extra}`);
    });
    if (edges.length > 5) {
      console.log(`  ... and ${edges.length - 5} more`);
    }
  });

  // Print function details
  console.log('\n\n🔧 FUNCTION DETAILS');
  console.log('-'.repeat(40));
  const functions = graph.nodes.filter(n => n.kind === 'function');
  functions.forEach(fn => {
    console.log(`\n${fn.name}${fn.isAsync ? ' (async)' : ''}${fn.exported ? ' [exported]' : ''}:`);
    
    // Find edges for this function
    const fnEdges = graph.edges.filter(e => e.from === fn.id || e.from.startsWith(fn.id + ':'));
    const calls = fnEdges.filter(e => e.kind === 'call');
    const cfg = fnEdges.filter(e => e.kind === 'cfg');
    const defines = fnEdges.filter(e => e.kind === 'defines');
    const uses = fnEdges.filter(e => e.kind === 'uses');
    
    console.log(`  - CFG edges: ${cfg.length}`);
    console.log(`  - DFG defines: ${defines.length}`);
    console.log(`  - DFG uses: ${uses.length}`);
    console.log(`  - Calls: ${calls.length}`);
    if (calls.length > 0) {
      calls.forEach(c => console.log(`    -> ${c.to}`));
    }
  });

  console.log('\n' + '='.repeat(60));
  console.log('Graph building complete! No AI was called.');
  console.log('='.repeat(60));
}

main().catch(console.error);
