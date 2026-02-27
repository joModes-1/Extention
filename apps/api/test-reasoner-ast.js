const fs = require('fs');
const path = require('path');
const ts = require('typescript');

// Load environment variables
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

// Load validators
const { AnthropicClaudeValidator, GroqMixtralValidator } = require('../../packages/validators/code/claude/index.js');
const GroqLlamaValidator = require('../../packages/validators/code/groq/index.js');
const GeminiValidator = require('../../packages/validators/code/gemini/index.js');

const REASONER_DIR = path.join(__dirname, 'src', 'reasoner');

// Proper TypeScript AST parsing to extract nodes and edges
function parseTypeScriptFile(filePath, fileName) {
  const content = fs.readFileSync(filePath, 'utf-8');
  const sourceFile = ts.createSourceFile(fileName, content, ts.ScriptTarget.Latest, true);

  const nodes = [];
  const edges = [];
  let nodeIdCounter = 0;

  function getLine(node) {
    const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    return line + 1;
  }

  function visit(node) {
    // Functions
    if (ts.isFunctionDeclaration(node) && node.name) {
      const id = `${fileName}_func_${node.name.text}_${nodeIdCounter++}`;
      nodes.push({
        id,
        name: node.name.text,
        kind: 'function',
        range: {
          startLine: getLine(node),
          endLine: getLine(node) + (node.body ? node.body.getText().split('\n').length : 1),
          startCol: node.getStart(sourceFile),
          endCol: node.getEnd()
        }
      });
    }

    // Class declarations
    if (ts.isClassDeclaration(node) && node.name) {
      const classId = `${fileName}_class_${node.name.text}_${nodeIdCounter++}`;
      nodes.push({
        id: classId,
        name: node.name.text,
        kind: 'class',
        range: {
          startLine: getLine(node),
          endLine: getLine(node) + node.getText().split('\n').length,
          startCol: node.getStart(sourceFile),
          endCol: node.getEnd()
        }
      });

      // Class methods
      node.members.forEach((member, idx) => {
        if (ts.isMethodDeclaration(member) && member.name) {
          const methodName = member.name.getText(sourceFile);
          const methodId = `${classId}_method_${methodName}_${idx}`;
          nodes.push({
            id: methodId,
            name: methodName,
            kind: 'method',
            parentClass: node.name.text,
            range: {
              startLine: getLine(member),
              endLine: getLine(member) + (member.body ? member.body.getText().split('\n').length : 1),
              startCol: member.getStart(sourceFile),
              endCol: member.getEnd()
            }
          });

          // Edge: class contains method
          edges.push({
            id: `${classId}_contains_${methodId}`,
            from: classId,
            to: methodId,
            kind: 'contains'
          });
        }
      });
    }

    // Interfaces
    if (ts.isInterfaceDeclaration(node) && node.name) {
      nodes.push({
        id: `${fileName}_interface_${node.name.text}_${nodeIdCounter++}`,
        name: node.name.text,
        kind: 'interface',
        range: {
          startLine: getLine(node),
          endLine: getLine(node) + node.getText().split('\n').length,
          startCol: node.getStart(sourceFile),
          endCol: node.getEnd()
        }
      });
    }

    // Variable declarations (const, let, var)
    if (ts.isVariableDeclaration(node) && node.name) {
      const varName = node.name.getText(sourceFile);
      // Only capture top-level or exported variables
      if (ts.isSourceFile(node.parent.parent.parent) ||
          node.parent.parent.parent.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) {
        nodes.push({
          id: `${fileName}_var_${varName}_${nodeIdCounter++}`,
          name: varName,
          kind: 'variable',
          range: {
            startLine: getLine(node),
            endLine: getLine(node),
            startCol: node.getStart(sourceFile),
            endCol: node.getEnd()
          }
        });
      }
    }

    // Import declarations
    if (ts.isImportDeclaration(node) && node.moduleSpecifier) {
      const importPath = node.moduleSpecifier.getText(sourceFile).replace(/['"]/g, '');
      const importNames = [];

      if (node.importClause) {
        if (node.importClause.name) {
          importNames.push(node.importClause.name.text);
        }
        if (node.importClause.namedBindings) {
          if (ts.isNamedImports(node.importClause.namedBindings)) {
            node.importClause.namedBindings.elements.forEach(el => {
              importNames.push(el.name.text);
            });
          }
        }
      }

      edges.push({
        id: `${fileName}_import_${nodeIdCounter++}`,
        from: fileName,
        to: importPath,
        kind: 'import',
        importedNames: importNames,
        range: {
          startLine: getLine(node),
          endLine: getLine(node)
        }
      });
    }

    // Call expressions (function calls)
    if (ts.isCallExpression(node) && node.expression) {
      const callName = node.expression.getText(sourceFile);
      // Only capture calls to functions defined in this file
      const targetNode = nodes.find(n => n.name === callName);
      if (targetNode) {
        edges.push({
          id: `${fileName}_call_${nodeIdCounter++}`,
          from: 'current_context',
          to: targetNode.id,
          kind: 'call',
          callName,
          range: {
            startLine: getLine(node),
            endLine: getLine(node)
          }
        });
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);

  return {
    content,
    nodes,
    edges,
    lineCount: content.split('\n').length
  };
}

async function runMultiFileValidation() {
  console.log('\n' + '='.repeat(100));
  console.log('🚀 MULTI-FILE REASONER FOLDER VALIDATION (with proper AST parsing)');
  console.log('='.repeat(100) + '\n');

  // Parse command line arguments
  const args = process.argv.slice(2);
  let files = [];
  
  // Check for --files argument
  const filesArg = args.find(arg => arg.startsWith('--files='));
  if (filesArg) {
    const filePaths = filesArg.replace('--files=', '').split(',');
    files = filePaths.map(fp => {
      const fullPath = path.resolve(fp);
      const name = path.basename(fp);
      return { name, path: fullPath };
    }).filter(f => fs.existsSync(f.path));
    
    if (files.length === 0) {
      console.error('❌ No valid files found from --files argument');
      process.exit(1);
    }
    console.log(`📁 Custom files to validate (${files.length} files):`);
  } else {
    // Default: Load all 3 reasoner files
    files = [
      { name: 'index.ts', path: path.join(REASONER_DIR, 'index.ts') },
      { name: 'aiReasoningService.ts', path: path.join(REASONER_DIR, 'aiReasoningService.ts') },
      { name: 'normalizationService.ts', path: path.join(REASONER_DIR, 'normalizationService.ts') }
    ];
    console.log('📁 Files to validate (default reasoner folder):');
  }
  const fileGraphs = [];
  let totalLines = 0;
  let totalNodes = 0;
  let totalEdges = 0;

  for (const file of files) {
    const parseResult = parseTypeScriptFile(file.path, file.name);
    totalLines += parseResult.lineCount;
    totalNodes += parseResult.nodes.length;
    totalEdges += parseResult.edges.length;

    fileGraphs.push({
      name: file.name,
      path: file.path,
      ...parseResult
    });

    console.log(`   • ${file.name}:`);
    console.log(`     ${parseResult.lineCount} lines, ${parseResult.nodes.length} nodes, ${parseResult.edges.length} edges`);

    // Show node breakdown
    const nodeTypes = {};
    parseResult.nodes.forEach(n => {
      nodeTypes[n.kind] = (nodeTypes[n.kind] || 0) + 1;
    });
    Object.entries(nodeTypes).forEach(([type, count]) => {
      console.log(`       - ${type}s: ${count}`);
    });
  }

  console.log(`\n📊 TOTAL: ${files.length} files, ${totalLines} lines, ${totalNodes} nodes, ${totalEdges} edges\n`);

  // Create slices from line ranges (50 lines per slice)
  const allSlices = [];
  const linesPerSlice = 50;

  for (const file of fileGraphs) {
    const numSlices = Math.ceil(file.lineCount / linesPerSlice);

    for (let i = 0; i < numSlices; i++) {
      const startLine = i * linesPerSlice + 1;
      const endLine = Math.min((i + 1) * linesPerSlice, file.lineCount);

      // Find nodes in this slice
      const sliceNodes = file.nodes.filter(n =>
        n.range.startLine >= startLine && n.range.startLine <= endLine
      );

      // Find edges connected to these nodes
      const sliceEdges = file.edges.filter(e =>
        sliceNodes.some(n => n.id === e.from || n.id === e.to) ||
        (e.range && e.range.startLine >= startLine && e.range.startLine <= endLine)
      );

      const sliceCode = file.content.split('\n').slice(startLine - 1, endLine).join('\n');

      allSlices.push({
        sliceId: `${file.name}_slice_${i}`,
        fileName: file.name,
        authoritativeRange: { startLine, endLine, startCol: 1, endCol: 1 },
        graph: {
          nodes: sliceNodes,
          edges: sliceEdges
        },
        code: sliceCode
      });
    }
  }

  console.log(`🍰 Created ${allSlices.length} slices total\n`);

  // Show slice breakdown
  files.forEach(f => {
    const fileSlices = allSlices.filter(s => s.fileName === f.name);
    const fileGraph = fileGraphs.find(g => g.name === f.name);
    console.log(`   ${f.name}: ${fileSlices.length} slices`);

    // Show non-empty slices
    const nonEmptySlices = fileSlices.filter(s => s.graph.nodes.length > 0);
    if (nonEmptySlices.length > 0) {
      nonEmptySlices.forEach((slice, i) => {
        console.log(`      Slice ${fileSlices.indexOf(slice) + 1}: lines ${slice.authoritativeRange.startLine}-${slice.authoritativeRange.endLine}`);
        console.log(`        → ${slice.graph.nodes.length} nodes, ${slice.graph.edges.length} edges`);
        slice.graph.nodes.slice(0, 3).forEach(n => {
          console.log(`          • ${n.kind}: ${n.name}`);
        });
        if (slice.graph.nodes.length > 3) {
          console.log(`          ... and ${slice.graph.nodes.length - 3} more`);
        }
      });
    }
  });

  // Cross-file connectivity
  console.log('\n🔀 CROSS-FILE CONNECTIVITY:');
  const importEdges = allSlices.flatMap(s => s.graph.edges.filter(e => e.kind === 'import'));
  if (importEdges.length > 0) {
    importEdges.forEach(edge => {
      console.log(`   ${edge.from} → ${edge.to}`);
      if (edge.importedNames?.length > 0) {
        console.log(`     imports: ${edge.importedNames.join(', ')}`);
      }
    });
  } else {
    console.log('   (No cross-file imports detected)');
  }

  // Convert raw graph slices to semantic compressed format
  function buildSemanticSlices(rawSlices, fileGraphs) {
    const semanticSlices = [];
    
    for (const slice of rawSlices) {
      const fileGraph = fileGraphs.find(f => f.name === slice.fileName);
      if (!fileGraph) continue;
      
      // Get function nodes from this slice
      const functionNodes = slice.graph.nodes.filter(n => n.kind === 'function' || n.kind === 'method');
      
      for (const func of functionNodes) {
        const startLine = func.range.startLine;
        const endLine = func.range.endLine;
        const lineCount = endLine - startLine + 1;
        
        // Extract actual code snippet
        const codeSnippet = fileGraph.content.split('\n').slice(startLine - 1, endLine).join('\n');
        
        // Get calls from edges
        const callEdges = slice.graph.edges.filter(e => e.kind === 'call' && e.from === func.id);
        const calls = callEdges.map(e => e.callName || e.to).filter(Boolean);
        
        // Get imports
        const importEdges = slice.graph.edges.filter(e => e.kind === 'import');
        
        // Simple complexity check
        const complexity = codeSnippet.split(/\b(if|else|for|while|switch|catch)\b/).length;
        
        // Check for async
        const isAsync = /\basync\b/.test(codeSnippet);
        
        // Check for error handling
        const hasErrorHandling = /\btry\b|\bcatch\b|\bfinally\b/.test(codeSnippet);
        
        // Check for loops
        const hasLoops = /\bfor\b|\bwhile\b/.test(codeSnippet);
        
        // Check for conditionals
        const hasConditionals = /\bif\b|\bswitch\b|\?\s*/.test(codeSnippet);
        
        // Check for mutations (simplified)
        const mutations = [];
        if (/\bthis\.\w+\s*=/.test(codeSnippet)) mutations.push('instance mutation');
        if (/\b\w+\s*=\s*[^=]/.test(codeSnippet) && !/\bconst\b|\blet\b|\bvar\b/.test(codeSnippet)) mutations.push('variable assignment');
        
        semanticSlices.push({
          function: func.name,
          signature: `${isAsync ? 'async ' : ''}${func.name}()`,
          lines: `${startLine}-${endLine}`,
          lineCount,
          complexity,
          isAsync,
          exported: /\bexport\b/.test(codeSnippet),
          codeSnippet,
          semantics: {
            calls,
            callCount: calls.length,
            hasAsync,
            hasErrorHandling,
            hasLoops,
            hasConditionals,
            mutations
          },
          fileName: slice.fileName,
          startLine,
          endLine
        });
      }
    }
    
    return semanticSlices;
  }

  // Build semantic slices from raw slices
  const semanticSlices = buildSemanticSlices(allSlices, fileGraphs);
  console.log(`🧠 Built ${semanticSlices.length} semantic function slices\n`);
  
  // Calculate and display token estimates
  const oldFormatSize = JSON.stringify(allSlices).length;
  const estimatedOldTokens = Math.ceil(oldFormatSize / 4);
  const newFormatSize = JSON.stringify(semanticSlices).length;
  const estimatedNewTokens = Math.ceil(newFormatSize / 4);
  const savings = Math.round((1 - newFormatSize / oldFormatSize) * 100);
  
  console.log(`\n📊 TOKEN SIZE COMPARISON:`);
  console.log(`   Raw graph format: ~${estimatedOldTokens} tokens (${oldFormatSize} chars)`);
  console.log(`   Semantic format: ~${estimatedNewTokens} tokens (${newFormatSize} chars)`);
  console.log(`   Savings: ${savings}% reduction\n`);
  const context = {
    privacyMode: 'standard',
    programGraphSummary: {
      fileCount: files.length,
      totalSlices: semanticSlices.length,
      totalNodes,
      totalEdges,
      lineCount: totalLines,
      isMultiFile: true
    },
    programGraphSlices: semanticSlices,
    collaborativeMode: true
  };

  const input = {
    content: '// Multi-file validation of reasoner folder',
    fileName: 'reasoner-folder',
    language: 'typescript'
  };

  // Run validators
  const validators = [
    { name: '🔵 REAL ANTHROPIC CLAUDE', validator: new AnthropicClaudeValidator(), envVar: 'ANTHROPIC_API_KEY' },
    { name: '🟢 GROQ LLAMA 70B-ALT', validator: new GroqMixtralValidator({ model: 'llama-3.3-70b-versatile' }), envVar: 'GROQ_API_KEY' },
    { name: '🟢 GROQ LLAMA 70B', validator: new GroqLlamaValidator({ model: 'llama-3.3-70b-versatile' }), envVar: 'GROQ_API_KEY' },
    { name: '🟢 GROQ LLAMA (TERTIARY)', validator: new GroqLlamaValidator({ model: 'compound-beta' }), envVar: 'GROQ_API_KEY' },
    { name: '🟡 GEMINI VALIDATOR', validator: new GeminiValidator(), envVar: 'GEMINI_API_KEY' }
  ];

  const results = [];

  for (const { name, validator, envVar } of validators) {
    console.log('\n' + '─'.repeat(80));
    console.log(`${name}`);
    console.log('─'.repeat(80));

    if (!process.env[envVar] || process.env[envVar].includes('your_')) {
      console.log(`   ⚠️  ${envVar} not set - skipping`);
      continue;
    }

    try {
      const startTime = Date.now();
      const result = await validator.validate(input, context);
      const duration = Date.now() - startTime;

      console.log(`   Status: ${result.status || 'succeeded'}`);
      console.log(`   Issues: ${result.issues?.length || 0}`);
      console.log(`   Tokens: ${result.metadata?.tokensUsed || 0}`);
      console.log(`   Batches: ${result.metadata?.batchCount || 1}`);
      console.log(`   Duration: ${duration}ms`);

      if (result.issues && result.issues.length > 0) {
        console.log(`\n   📋 All ${result.issues.length} issues:`);
        result.issues.forEach((issue, i) => {
          const msg = issue.message?.substring(0, 100) || 'No message';
          console.log(`      ${i + 1}. [${issue.severity?.toUpperCase()}] Line ${issue.range?.startLine || '?'}: ${msg}...`);
        });
      }

      results.push({ name, result, duration });

    } catch (error) {
      console.error(`   ❌ Error: ${error.message}`);
    }
  }

  // Summary table
  console.log('\n' + '='.repeat(100));
  console.log('📊 MULTI-FILE VALIDATION SUMMARY');
  console.log('='.repeat(100));
  console.log();
  console.log('Files analyzed:');
  fileGraphs.forEach(f => {
    const slices = allSlices.filter(s => s.fileName === f.name).length;
    console.log(`   • ${f.name}: ${f.lineCount} lines, ${f.nodes.length} nodes, ${slices} slices`);
  });

  console.log();
  console.log('Validator results:');
  console.log('┌─────────────────────────────────┬────────┬─────────┬─────────┬────────────┐');
  console.log('│ Validator                       │ Issues │ Tokens  │ Batches │ Duration   │');
  console.log('├─────────────────────────────────┼────────┼─────────┼─────────┼────────────┤');

  let totalIssues = 0;
  let totalTokens = 0;

  for (const { name, result, duration } of results) {
    const shortName = name.replace(/[🔵🟢🟡]/g, '').trim().substring(0, 31).padEnd(31);
    const issues = result.issues?.length || 0;
    const tokens = result.metadata?.tokensUsed || 0;
    const batches = result.metadata?.batchCount || 1;
    totalIssues += issues;
    totalTokens += tokens;
    console.log(`│ ${shortName} │ ${String(issues).padStart(6)} │ ${String(tokens).padStart(7)} │ ${String(batches).padStart(7)} │ ${String(duration).padStart(7)}ms │`);
  }

  console.log('├─────────────────────────────────┼────────┼─────────┼─────────┼────────────┤');
  console.log(`│ TOTAL                           │ ${String(totalIssues).padStart(6)} │ ${String(totalTokens).padStart(7)} │         │            │`);
  console.log('└─────────────────────────────────┴────────┴─────────┴─────────┴────────────┘');
  console.log();
  console.log('✅ Multi-file validation complete!');
  console.log();
}

runMultiFileValidation().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
