const fs = require('fs');
const path = require('path');

// Load environment variables from .env file
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

async function main() {
  console.log('\n=== DEEP GRAPH & CROSS-FILE ANALYSIS TEST ===\n');
  
  // Enable debug mode
  process.env.DEBUG_PROGRAM_GRAPH = 'true';
  process.env.VALIDATOR_TIMEOUT_MS = '0';
  
  const { loadValidators, getValidatorInstances } = require('./dist/validators');
  const { runValidators } = require('./dist/orchestrator/runner');
  const { NormalizationService } = require('./dist/reasoner');
  
  console.log('1. Loading validators...');
  await loadValidators();
  const validators = await getValidatorInstances();
  console.log(`   ✓ Loaded ${validators.length} validators\n`);
  
  // Load both test files
  const utilsPath = path.join(__dirname, '..', '..', 'test-cross-file-utils.ts');
  const mainPath = path.join(__dirname, '..', '..', 'test-cross-file-main.ts');
  
  const utilsContent = fs.readFileSync(utilsPath, 'utf-8');
  const mainContent = fs.readFileSync(mainPath, 'utf-8');
  
  console.log('2. Test files loaded:');
  console.log(`   - utils.ts: ${utilsContent.split('\n').length} lines (function definitions)`);
  console.log(`   - main.ts: ${mainContent.split('\n').length} lines (function calls)\n`);
  
  // Build program graph manually to analyze structure
  console.log('3. Building program graph for deep analysis...\n');
  const normalizationService = new NormalizationService();
  
  // Analyze utils.ts (function definitions)
  console.log('=== ANALYZING utils.ts (Function Definitions) ===');
  const utilsGraph = await normalizationService.buildProgramGraphFromContent(
    utilsContent,
    'test-cross-file-utils.ts',
    'typescript'
  );
  analyzeGraphStructure(utilsGraph, 'utils.ts');
  
  // Analyze main.ts (function calls and imports)
  console.log('\n=== ANALYZING main.ts (Function Calls & Imports) ===');
  const mainGraph = await normalizationService.buildProgramGraphFromContent(
    mainContent,
    'test-cross-file-main.ts',
    'typescript'
  );
  analyzeGraphStructure(mainGraph, 'main.ts');
  
  // Run validation on main.ts to see if cross-file issues are detected
  console.log('\n=== RUNNING VALIDATION ON main.ts ===\n');
  
  const input = {
    content: mainContent,
    fileName: 'test-cross-file-main.ts',
    language: 'typescript'
  };
  
  const context = {
    privacyMode: 'standard',
    workspaceRoot: path.dirname(mainPath)
  };
  
  const startTime = Date.now();
  const results = await runValidators(validators, input, context, {
    layeredMode: true,
    userPlan: 'pro'
  });
  const duration = Date.now() - startTime;
  
  // Analyze results
  console.log('\n=== VALIDATION RESULTS ===\n');
  
  let totalIssues = 0;
  let totalTokens = 0;
  const issuesByValidator = [];
  
  for (const result of results) {
    const md = result.metadata || {};
    const name = md.validatorName || 'unknown';
    const issueCount = (result.issues || []).length;
    const tokens = md.tokensUsed || 0;
    
    totalIssues += issueCount;
    if (tokens > 0) totalTokens += tokens;
    
    issuesByValidator.push({
      name,
      issues: issueCount,
      tokens,
      model: md.model,
      error: md.error
    });
    
    if (issueCount > 0 || tokens > 0) {
      console.log(`${name}:`);
      console.log(`  Issues: ${issueCount}`);
      if (tokens > 0) console.log(`  Tokens: ${tokens.toLocaleString()}`);
      if (md.model) console.log(`  Model: ${md.model}`);
      
      // Show sample issues
      if (result.issues && result.issues.length > 0) {
        console.log('  Sample issues:');
        result.issues.slice(0, 3).forEach((issue, i) => {
          console.log(`    ${i + 1}. [${issue.severity}] ${issue.message.substring(0, 80)}...`);
          if (issue.range) {
            console.log(`       Line ${issue.range.startLine}:${issue.range.startCol}`);
          }
        });
      }
      console.log('');
    }
  }
  
  console.log('=== SUMMARY ===');
  console.log(`Total issues found: ${totalIssues}`);
  console.log(`Total tokens used: ${totalTokens.toLocaleString()}`);
  console.log(`Duration: ${duration}ms`);
  console.log(`AI validators ran: ${issuesByValidator.filter(v => v.tokens > 0).length}`);
  
  // Cross-file detection analysis
  console.log('\n=== CROSS-FILE ISSUE DETECTION ===');
  console.log('Looking for issues that span across files...');
  
  const crossFilePatterns = [
    'eval',
    'prototype',
    'pollution',
    'connection',
    'memory',
    'leak',
    'unsafe',
    'async',
    'race'
  ];
  
  const allIssues = results.flatMap(r => r.issues || []);
  const crossFileIssues = allIssues.filter(issue => {
    const msg = (issue.message || '').toLowerCase();
    return crossFilePatterns.some(p => msg.includes(p));
  });
  
  console.log(`Issues matching cross-file patterns: ${crossFileIssues.length}`);
  
  if (crossFileIssues.length > 0) {
    console.log('\nCross-file related issues:');
    crossFileIssues.slice(0, 5).forEach((issue, i) => {
      console.log(`  ${i + 1}. ${issue.source || 'unknown'}`);
      console.log(`     ${issue.message.substring(0, 100)}...`);
      console.log(`     Line ${issue.range?.startLine || '?'}`);
    });
  }
  
  // Token efficiency check
  console.log('\n=== TOKEN EFFICIENCY ===');
  if (totalTokens > 0) {
    const avgPerAI = totalTokens / issuesByValidator.filter(v => v.tokens > 0).length;
    console.log(`Average tokens per AI: ${avgPerAI.toLocaleString()}`);
    
    if (avgPerAI < 10000) {
      console.log('✅ Graph truncation working: Low token usage');
    } else if (avgPerAI > 20000) {
      console.log('⚠️ High token usage - may indicate graph leak');
    }
  }
  
  console.log('\n=== TEST COMPLETE ===\n');
}

function analyzeGraphStructure(graph, fileName) {
  if (!graph) {
    console.log(`   ⚠️ No graph generated for ${fileName}`);
    return;
  }
  
  const nodes = graph.nodes || [];
  const edges = graph.edges || [];
  
  console.log(`   Graph for ${fileName}:`);
  console.log(`     Nodes: ${nodes.length}`);
  console.log(`     Edges: ${edges.length}`);
  
  // Analyze node types
  const nodeTypes = {};
  nodes.forEach(n => {
    const kind = n.kind || 'unknown';
    nodeTypes[kind] = (nodeTypes[kind] || 0) + 1;
  });
  console.log(`     Node types:`, nodeTypes);
  
  // Analyze edge types
  const edgeTypes = {};
  edges.forEach(e => {
    const kind = e.kind || 'unknown';
    edgeTypes[kind] = (edgeTypes[kind] || 0) + 1;
  });
  console.log(`     Edge types:`, edgeTypes);
  
  // Find function nodes
  const functionNodes = nodes.filter(n => n.kind === 'function');
  if (functionNodes.length > 0) {
    console.log(`     Functions defined:`);
    functionNodes.slice(0, 5).forEach(fn => {
      console.log(`       - ${fn.name || fn.id} (line ${fn.range?.startLine || '?'})`);
    });
  }
  
  // Find call edges (function calls)
  const callEdges = edges.filter(e => e.kind === 'call');
  if (callEdges.length > 0) {
    console.log(`     Function calls: ${callEdges.length}`);
  }
  
  // Find import/export patterns
  const importNodes = nodes.filter(n => 
    n.kind === 'import' || 
    (n.name && n.name.includes('import'))
  );
  if (importNodes.length > 0) {
    console.log(`     Imports found: ${importNodes.length}`);
  }
}

main().catch(err => {
  console.error('Test failed:', err);
  console.error(err.stack);
  process.exit(1);
});
