const { NormalizationService } = require('./dist/reasoner');
const fs = require('fs');
const path = require('path');

const normalizationService = new NormalizationService();

// Test with a file that has actual top-level functions
const testFile = path.join(__dirname, '..', '..', 'test-cross-file-main.ts');

if (!fs.existsSync(testFile)) {
  console.log('Test file not found, using normalizationService.ts instead');
  process.exit(1);
}

const content = fs.readFileSync(testFile, 'utf-8');

console.log('\n' + '='.repeat(80));
console.log('📊 REAL TOKEN SAVINGS MEASUREMENT');
console.log('='.repeat(80));
console.log(`\n📄 File: ${path.basename(testFile)} (${content.length.toLocaleString()} chars, ${content.split('\n').length} lines)\n`);

async function measure() {
  // Build program graph
  const startBuild = Date.now();
  const graph = await normalizationService.buildProgramGraphFromContent(content, path.basename(testFile), 'typescript');
  const buildTime = Date.now() - startBuild;

  const functionCount = graph.nodes?.filter(n => n.kind === 'function').length || 0;
  
  console.log(`⚡ Graph build time: ${buildTime}ms`);
  console.log(`   Functions found: ${functionCount}`);
  console.log(`   Total nodes: ${graph.nodes?.length || 0}`);
  console.log(`   Total edges: ${graph.edges?.length || 0}`);
  console.log(`   Source text stored: ${graph.sourceText?.length?.toLocaleString() || 0} chars\n`);

  if (functionCount === 0) {
    console.log('❌ No functions found in this file. Try a different file.');
    process.exit(1);
  }

  // OLD: Simulate the old comprehensive slices format
  const oldSlices = [];
  const functionNodes = graph.nodes.filter(n => n.kind === 'function');
  
  for (const fn of functionNodes.slice(0, 15)) {
    // Find related nodes and edges (what old format included)
    const relevantNodes = graph.nodes.filter(n => 
      n.id === fn.id || 
      n.fnId === fn.id || 
      (n.range?.startLine >= fn.range?.startLine && n.range?.endLine <= fn.range?.endLine)
    ).slice(0, 10);
    
    const nodeIds = new Set(relevantNodes.map(n => n.id));
    const relevantEdges = graph.edges.filter(e => 
      nodeIds.has(e.from) || nodeIds.has(e.to)
    ).slice(0, 20);
    
    oldSlices.push({
      sliceId: `comprehensive:${fn.name}:1`,
      issueId: `function-analysis:${fn.name}`,
      issueType: 'function-analysis',
      authoritativeRange: fn.range,
      issue: { 
        id: `function:${fn.name}`, 
        source: 'graph-analysis', 
        ruleId: 'function-slice', 
        message: `Function analysis: ${fn.name}`, 
        severity: 'info', 
        range: fn.range 
      },
      context: { 
        enclosingFunction: fn, 
        sliceNodeCount: relevantNodes.length, 
        sliceEdgeCount: relevantEdges.length,
        functionMetadata: { name: fn.name, isAsync: fn.isAsync, exported: fn.exported }
      },
      graph: { 
        nodes: relevantNodes.map(n => ({ 
          id: n.id, kind: n.kind, range: n.range, name: n.name, fnId: n.fnId 
        })),
        edges: relevantEdges.map(e => ({ 
          id: e.id, kind: e.kind, from: e.from, to: e.to, cfgType: e.cfgType 
        }))
      }
    });
  }

  // NEW: Build semantic compressed slices
  const newSlices = normalizationService.buildSemanticSlices(graph, 15);

  // Measure actual sizes
  const oldJson = JSON.stringify(oldSlices);
  const newJson = JSON.stringify(newSlices);
  const oldTokens = Math.ceil(oldJson.length / 4);
  const newTokens = Math.ceil(newJson.length / 4);

  console.log('='.repeat(80));
  console.log('📊 ACTUAL TOKEN MEASUREMENT');
  console.log('='.repeat(80));
  
  console.log(`\nOLD FORMAT (Raw Graph Slices):`);
  console.log(`   Slices created: ${oldSlices.length}`);
  console.log(`   JSON chars: ${oldJson.length.toLocaleString()}`);
  console.log(`   Estimated tokens: ~${oldTokens.toLocaleString()}`);

  console.log(`\nNEW FORMAT (Semantic Compressed):`);
  console.log(`   Slices created: ${newSlices.length}`);
  console.log(`   JSON chars: ${newJson.length.toLocaleString()}`);
  console.log(`   Estimated tokens: ~${newTokens.toLocaleString()}`);

  const savings = oldTokens - newTokens;
  const percent = oldTokens > 0 ? ((savings / oldTokens) * 100).toFixed(1) : '0.0';
  const ratio = newTokens > 0 ? (oldTokens / newTokens).toFixed(1) : '1.0';

  console.log(`\n💰 REAL SAVINGS:`);
  console.log(`   Tokens saved: ${savings.toLocaleString()} (${percent}%)`);
  console.log(`   Compression ratio: ${ratio}:1`);
  console.log(`   Space saved: ${(oldJson.length - newJson.length).toLocaleString()} chars`);

  // Per-slice breakdown
  console.log(`\n📋 PER-SLICE BREAKDOWN:`);
  console.log(`   Old format avg: ~${Math.ceil(oldTokens / oldSlices.length)} tokens/slice`);
  console.log(`   New format avg: ~${Math.ceil(newTokens / newSlices.length)} tokens/slice`);

  // Show first slice comparison
  console.log('\n' + '='.repeat(80));
  console.log('📝 FIRST SLICE COMPARISON');
  console.log('='.repeat(80));
  
  console.log('\n--- OLD FORMAT (first 600 chars) ---');
  console.log(JSON.stringify(oldSlices[0]).substring(0, 600) + '...');
  console.log(`\nFull size: ${JSON.stringify(oldSlices[0]).length} chars`);

  if (newSlices.length > 0) {
    console.log('\n--- NEW FORMAT (full) ---');
    console.log(JSON.stringify(newSlices[0], null, 2));
    console.log(`\nFull size: ${JSON.stringify(newSlices[0]).length} chars`);
  }

  console.log('\n' + '='.repeat(80));
  console.log('✅ Measurement complete!');
  console.log('='.repeat(80) + '\n');
}

measure().catch(err => {
  console.error('Error:', err);
  process.exit(1);
});
