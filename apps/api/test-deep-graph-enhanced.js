const fs = require('fs');
const path = require('path');

// Load environment variables from .env file
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

// Enable maximum debug output
process.env.DEBUG_PROGRAM_GRAPH = 'true';
process.env.DEBUG_VALIDATION_FLOW = 'true';
process.env.VALIDATOR_TIMEOUT_MS = '0';

async function main() {
  console.log('\n' + '='.repeat(80));
  console.log('🔍 ENHANCED DEEP GRAPH & CROSS-FILE ANALYSIS TEST');
  console.log('='.repeat(80) + '\n');
  
  const { loadValidators, getValidatorInstances } = require('./dist/validators');
  const { runValidators } = require('./dist/orchestrator/runner');
  const { NormalizationService } = require('./dist/reasoner');
  
  console.log('📦 Loading validators...');
  await loadValidators();
  const validators = await getValidatorInstances();
  console.log(`   ✓ Loaded ${validators.length} validators:\n`);
  
  // Show validator details
  validators.forEach((v, i) => {
    const caps = v.manifest?.capabilities || {};
    console.log(`   ${i + 1}. ${v.manifest?.name || 'unknown'}`);
    console.log(`      ID: ${v.manifest?.source || 'N/A'}`);
    console.log(`      Type: ${v.manifest?.type || 'N/A'}`);
    console.log(`      Requires Network: ${caps.requiresNetwork || false}`);
    console.log(`      Requires Model: ${caps.requiresModel || 'N/A'}`);
    console.log('');
  });
  
  // Load both test files
  const utilsPath = path.join(__dirname, '..', '..', 'test-cross-file-utils.ts');
  const mainPath = path.join(__dirname, '..', '..', 'test-cross-file-main.ts');
  
  const utilsContent = fs.readFileSync(utilsPath, 'utf-8');
  const mainContent = fs.readFileSync(mainPath, 'utf-8');
  
  console.log('📄 Test files loaded:');
  console.log(`   - utils.ts: ${utilsContent.split('\n').length} lines (function definitions)`);
  console.log(`   - main.ts: ${mainContent.split('\n').length} lines (function calls)\n`);
  
  // Build program graph manually to analyze structure
  console.log('🔨 Building program graph for deep analysis...\n');
  const normalizationService = new NormalizationService();
  
  // Analyze utils.ts (function definitions)
  console.log('='.repeat(80));
  console.log('📊 ANALYZING utils.ts (Function Definitions)');
  console.log('='.repeat(80));
  const utilsGraph = await normalizationService.buildProgramGraphFromContent(
    utilsContent,
    'test-cross-file-utils.ts',
    'typescript'
  );
  analyzeGraphStructure(utilsGraph, 'utils.ts');
  
  // Build slices for utils.ts
  console.log('\n📐 Building slices for utils.ts...');
  const utilsSlices = normalizationService.buildComprehensiveProgramGraphSlices(
    utilsContent,
    utilsGraph,
    'test-cross-file-utils.ts',
    'typescript'
  );
  analyzeSlices(utilsSlices, 'utils.ts');
  
  // Analyze main.ts (function calls and imports)
  console.log('\n' + '='.repeat(80));
  console.log('📊 ANALYZING main.ts (Function Calls & Imports)');
  console.log('='.repeat(80));
  const mainGraph = await normalizationService.buildProgramGraphFromContent(
    mainContent,
    'test-cross-file-main.ts',
    'typescript'
  );
  analyzeGraphStructure(mainGraph, 'main.ts');
  
  // Build slices for main.ts
  console.log('\n📐 Building slices for main.ts...');
  const mainSlices = normalizationService.buildComprehensiveProgramGraphSlices(
    mainContent,
    mainGraph,
    'test-cross-file-main.ts',
    'typescript'
  );
  analyzeSlices(mainSlices, 'main.ts');
  
  // Run validation on main.ts with detailed logging
  console.log('\n' + '='.repeat(80));
  console.log('🚀 RUNNING VALIDATION ON main.ts (Detailed Flow)');
  console.log('='.repeat(80) + '\n');
  
  const input = {
    content: mainContent,
    fileName: 'test-cross-file-main.ts',
    language: 'typescript'
  };
  
  const context = {
    privacyMode: 'standard',
    workspaceRoot: path.dirname(mainPath)
  };
  
  console.log('📝 Input Configuration:');
  console.log(`   File: ${input.fileName}`);
  console.log(`   Language: ${input.language}`);
  console.log(`   Content Length: ${input.content.length} characters`);
  console.log(`   Lines: ${input.content.split('\n').length}`);
  console.log(`   Privacy Mode: ${context.privacyMode}`);
  console.log('');
  
  const startTime = Date.now();
  
  // Capture detailed validation flow
  let validationFlow = [];
  const originalConsoleLog = console.log;
  console.log = function(...args) {
    const msg = args.join(' ');
    if (msg.includes('Validator') || msg.includes('Layer') || msg.includes('slice') || msg.includes('graph')) {
      validationFlow.push({
        timestamp: Date.now(),
        message: msg,
        relativeTime: Date.now() - startTime
      });
    }
    originalConsoleLog.apply(console, args);
  };
  
  const results = await runValidators(validators, input, context, {
    layeredMode: true,
    userPlan: 'pro'
  });
  
  // Restore console.log
  console.log = originalConsoleLog;
  
  const duration = Date.now() - startTime;
  
  // Print validation flow timeline
  console.log('\n📋 Validation Flow Timeline:');
  console.log('-'.repeat(80));
  validationFlow.slice(0, 50).forEach((entry, i) => {
    const timeStr = entry.relativeTime.toString().padStart(5);
    const msg = entry.message.substring(0, 70);
    console.log(`   [${timeStr}ms] ${msg}${entry.message.length > 70 ? '...' : ''}`);
  });
  if (validationFlow.length > 50) {
    console.log(`   ... and ${validationFlow.length - 50} more events`);
  }
  console.log('-'.repeat(80));
  
  // Analyze results
  console.log('\n' + '='.repeat(80));
  console.log('📈 VALIDATION RESULTS');
  console.log('='.repeat(80) + '\n');
  
  let totalIssues = 0;
  let totalTokens = 0;
  const issuesByValidator = [];
  const layerBreakdown = { layer1: [], layer2: [], layer3: [] };
  
  for (const result of results) {
    const md = result.metadata || {};
    const name = md.validatorName || md.model || result.validatorId || 'unknown';
    const issueCount = (result.issues || []).length;
    const tokens = md.tokensUsed || 0;
    const isAI = tokens > 0 || md.model;
    
    totalIssues += issueCount;
    if (tokens > 0) totalTokens += tokens;
    
    issuesByValidator.push({
      name,
      issues: issueCount,
      tokens,
      model: md.model,
      error: md.error,
      executionTime: md.executionTime,
      isAI
    });
    
    // Categorize by layer
    if (isAI) {
      layerBreakdown.layer3.push({ name, issues: issueCount, tokens, model: md.model });
    } else if (issueCount > 0) {
      layerBreakdown.layer1.push({ name, issues: issueCount, tokens: 0, model: null });
    }
  }
  
  // Print layer breakdown
  console.log('🏗️ Layer Breakdown:\n');
  
  console.log('   Layer 1 (Local Validators):');
  if (layerBreakdown.layer1.length === 0) {
    console.log('      No local validators with issues');
  } else {
    layerBreakdown.layer1.forEach(v => {
      console.log(`      - ${v.name}: ${v.issues} issues`);
    });
  }
  
  console.log('\n   Layer 2 (Pattern Validators):');
  console.log('      Skipped - no pattern validator category configured');
  
  console.log('\n   Layer 3 (AI Consensus):');
  if (layerBreakdown.layer3.length === 0) {
    console.log('      No AI validators ran');
  } else {
    layerBreakdown.layer3.forEach(v => {
      console.log(`      - ${v.name} (${v.model}): ${v.issues} issues, ${v.tokens?.toLocaleString() || 0} tokens`);
    });
  }
  
  // Print per-validator detailed results
  console.log('\n📊 Detailed Per-Validator Results:\n');
  
  for (const v of issuesByValidator) {
    console.log(`   ${v.name}:`);
    console.log(`      Issues Found: ${v.issues}`);
    console.log(`      Tokens Used: ${v.tokens?.toLocaleString() || 'N/A'}`);
    console.log(`      Model: ${v.model || 'N/A'}`);
    console.log(`      Execution Time: ${v.executionTime ? v.executionTime + 'ms' : 'N/A'}`);
    if (v.error) console.log(`      ⚠️ Error: ${v.error}`);
    console.log('');
  }
  
  console.log('='.repeat(80));
  console.log('📊 FINAL SUMMARY');
  console.log('='.repeat(80));
  console.log(`   Total Issues Found: ${totalIssues}`);
  console.log(`   Total Tokens Used: ${totalTokens.toLocaleString()}`);
  console.log(`   Duration: ${duration}ms`);
  console.log(`   AI Validators Ran: ${layerBreakdown.layer3.length}`);
  console.log(`   Local Validators with Issues: ${layerBreakdown.layer1.length}`);
  console.log(`   Average Tokens per AI: ${layerBreakdown.layer3.length > 0 ? (totalTokens / layerBreakdown.layer3.length).toLocaleString() : 'N/A'}`);
  console.log('='.repeat(80));
  
  // Cross-file detection analysis
  console.log('\n' + '='.repeat(80));
  console.log('🔗 CROSS-FILE ISSUE DETECTION');
  console.log('='.repeat(80));
  
  const crossFilePatterns = [
    'eval', 'prototype', 'pollution', 'connection', 'memory', 'leak',
    'unsafe', 'async', 'race', 'import', 'export', 'function', 'call'
  ];
  
  const allIssues = results.flatMap(r => (r.issues || []).map(i => ({ ...i, validator: r.metadata?.validatorName || 'unknown' })));
  const crossFileIssues = allIssues.filter(issue => {
    const msg = (issue.message || '').toLowerCase();
    return crossFilePatterns.some(p => msg.includes(p));
  });
  
  console.log(`\n   Found ${crossFileIssues.length} cross-file related issues:\n`);
  
  if (crossFileIssues.length > 0) {
    crossFileIssues.slice(0, 10).forEach((issue, i) => {
      console.log(`   ${i + 1}. [${issue.severity?.toUpperCase()}] ${issue.validator}`);
      console.log(`      Message: ${issue.message?.substring(0, 100)}${issue.message?.length > 100 ? '...' : ''}`);
      if (issue.range) {
        console.log(`      Location: Line ${issue.range.startLine}${issue.range.startCol ? ':' + issue.range.startCol : ''}`);
      }
      console.log('');
    });
  }
  
  // Token efficiency analysis
  console.log('='.repeat(80));
  console.log('💰 TOKEN EFFICIENCY ANALYSIS');
  console.log('='.repeat(80));
  
  if (totalTokens > 0) {
    const avgPerAI = totalTokens / layerBreakdown.layer3.length;
    console.log(`\n   Total AI Validators: ${layerBreakdown.layer3.length}`);
    console.log(`   Total Tokens: ${totalTokens.toLocaleString()}`);
    console.log(`   Average per AI: ${avgPerAI.toLocaleString()}`);
    
    if (avgPerAI < 10000) {
      console.log('   Status: ✅ Graph truncation working efficiently');
    } else if (avgPerAI < 20000) {
      console.log('   Status: ⚠️ Moderate token usage - acceptable');
    } else {
      console.log('   Status: 🔴 High token usage - check for graph leaks');
    }
    
    // Per-model breakdown
    console.log('\n   Per-Model Token Usage:');
    const byModel = {};
    layerBreakdown.layer3.forEach(v => {
      if (!byModel[v.model]) byModel[v.model] = { count: 0, total: 0 };
      byModel[v.model].count++;
      byModel[v.model].total += v.tokens || 0;
    });
    
    Object.entries(byModel).forEach(([model, data]) => {
      const avg = Math.round(data.total / data.count);
      console.log(`      ${model}: ${data.total.toLocaleString()} total (${data.count} calls, ${avg.toLocaleString()} avg)`);
    });
  }
  
  console.log('\n' + '='.repeat(80));
  console.log('✅ ENHANCED TEST COMPLETE');
  console.log('='.repeat(80) + '\n');
}

function analyzeGraphStructure(graph, fileName) {
  if (!graph) {
    console.log(`   ⚠️ No graph generated for ${fileName}`);
    return;
  }
  
  const nodes = graph.nodes || [];
  const edges = graph.edges || [];
  
  console.log(`\n   📊 Graph Statistics for ${fileName}:`);
  console.log(`      Total Nodes: ${nodes.length}`);
  console.log(`      Total Edges: ${edges.length}`);
  
  // Analyze node types
  const nodeTypes = {};
  nodes.forEach(n => {
    const kind = n.kind || 'unknown';
    nodeTypes[kind] = (nodeTypes[kind] || 0) + 1;
  });
  
  console.log('\n      Node Types:');
  Object.entries(nodeTypes).forEach(([type, count]) => {
    console.log(`        - ${type}: ${count}`);
  });
  
  // Analyze edge types
  const edgeTypes = {};
  edges.forEach(e => {
    const kind = e.kind || 'unknown';
    edgeTypes[kind] = (edgeTypes[kind] || 0) + 1;
  });
  
  console.log('\n      Edge Types:');
  Object.entries(edgeTypes).forEach(([type, count]) => {
    console.log(`        - ${type}: ${count}`);
  });
  
  // Find function nodes
  const functionNodes = nodes.filter(n => n.kind === 'function');
  if (functionNodes.length > 0) {
    console.log(`\n      📋 Functions Defined (${functionNodes.length}):`);
    functionNodes.forEach(fn => {
      console.log(`        - ${fn.name || fn.id} (line ${fn.range?.startLine || '?'})`);
    });
  }
  
  // Find call edges
  const callEdges = edges.filter(e => e.kind === 'call');
  if (callEdges.length > 0) {
    console.log(`\n      📞 Function Calls: ${callEdges.length}`);
  }
  
  // Summary
  console.log(`\n      🔍 Graph Density: ${edges.length} edges / ${nodes.length} nodes = ${(edges.length / Math.max(nodes.length, 1)).toFixed(2)} edges per node`);
}

function analyzeSlices(slices, fileName) {
  if (!slices || !Array.isArray(slices)) {
    console.log(`   ⚠️ No slices generated for ${fileName}`);
    return;
  }
  
  console.log(`\n   🍰 Slice Analysis for ${fileName}:`);
  console.log(`      Total Slices: ${slices.length}`);
  
  if (slices.length === 0) return;
  
  // Analyze each slice
  slices.forEach((slice, i) => {
    const graph = slice.graph || {};
    const nodes = graph.nodes || [];
    const edges = graph.edges || [];
    const issue = slice.issue || {};
    
    console.log(`\n      Slice ${i + 1}:`);
    console.log(`        ID: ${slice.sliceId || 'N/A'}`);
    console.log(`        Issue Type: ${slice.issueType || 'N/A'}`);
    console.log(`        Nodes: ${nodes.length}`);
    console.log(`        Edges: ${edges.length}`);
    console.log(`        Line Range: ${slice.authoritativeRange?.startLine || '?'} - ${slice.authoritativeRange?.endLine || '?'}`);
    if (issue.message) {
      console.log(`        Original Issue: ${issue.message.substring(0, 60)}${issue.message.length > 60 ? '...' : ''}`);
    }
    
    // Show enclosing function if available
    if (slice.context?.enclosingFunction) {
      console.log(`        Enclosing Function: ${slice.context.enclosingFunction.name || slice.context.enclosingFunction.id}`);
    }
  });
  
  // Summary statistics
  const totalSliceNodes = slices.reduce((sum, s) => sum + ((s.graph?.nodes || []).length), 0);
  const totalSliceEdges = slices.reduce((sum, s) => sum + ((s.graph?.edges || []).length), 0);
  
  console.log(`\n      📊 Slice Summary:`);
  console.log(`        Average nodes per slice: ${(totalSliceNodes / slices.length).toFixed(1)}`);
  console.log(`        Average edges per slice: ${(totalSliceEdges / slices.length).toFixed(1)}`);
  console.log(`        Total subgraph nodes: ${totalSliceNodes}`);
  console.log(`        Total subgraph edges: ${totalSliceEdges}`);
}

main().catch(err => {
  console.error('\n❌ Test failed:', err);
  console.error(err.stack);
  process.exit(1);
});
