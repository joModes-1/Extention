// Sample mock data simulating what the OLD format looked like
const mockOldSlice = {
  sliceId: "comprehensive:makeStableId:1",
  issueId: "function-analysis:makeStableId",
  issueType: "function-analysis",
  authoritativeRange: { startLine: 707, startCol: 3, endLine: 709, endCol: 4 },
  issue: {
    id: "function:makeStableId",
    source: "graph-analysis",
    ruleId: "function-slice",
    message: "Function analysis: makeStableId",
    severity: "info",
    range: { startLine: 707, startCol: 3, endLine: 709, endCol: 4 }
  },
  context: {
    enclosingFunction: {
      id: "fn:makeStableId:707:3-709:4",
      kind: "function",
      name: "makeStableId",
      isAsync: false,
      exported: false,
      range: { startLine: 707, startCol: 3, endLine: 709, endCol: 4 }
    },
    sliceNodeCount: 5,
    sliceEdgeCount: 4,
    fileContext: { fileName: "normalizationService.ts" },
    functionMetadata: { name: "makeStableId", isAsync: false, exported: false }
  },
  graph: {
    nodes: [
      { id: "fn:makeStableId:707:3-709:4", kind: "function", range: { startLine: 707 }, name: "makeStableId" },
      { id: "cfg_if:707:15-707:20", kind: "cfg_if", syntaxKind: "IfStatement", range: { startLine: 707 } },
      { id: "cfg_node:708:5-708:10", kind: "cfg_node", syntaxKind: "ReturnStatement", range: { startLine: 708 } },
      { id: "cfg_join:709:1-709:4", kind: "cfg_join", range: { startLine: 709 } },
      { id: "var_def:707:30-707:35", kind: "var_def", name: "result", range: { startLine: 707 } }
    ],
    edges: [
      { id: "fn:makeStableId->cfg_if:entry", kind: "cfg", from: "fn:makeStableId:707:3-709:4", to: "cfg_if:707:15-707:20", cfgType: "entry" },
      { id: "cfg_if->cfg_node:true", kind: "cfg", from: "cfg_if:707:15-707:20", to: "cfg_node:708:5-708:10", cfgType: "true" },
      { id: "cfg_node->cfg_join:next", kind: "cfg", from: "cfg_node:708:5-708:10", to: "cfg_join:709:1-709:4", cfgType: "next" },
      { id: "fn:makeStableId->var_def:defines", kind: "defines", from: "fn:makeStableId:707:3-709:4", to: "var_def:707:30-707:35" }
    ]
  }
};

// Sample NEW semantic compressed format
const mockNewSlice = {
  function: "makeStableId",
  signature: "private makeStableId(kind: string, name: string, sl: number, sc: number, el: number, ec: number): string",
  lines: "707-709",
  lineCount: 3,
  exported: false,
  isAsync: false,
  complexity: "low",
  semantics: {
    calls: [],
    callCount: 0,
    mutations: [],
    hasAsync: false,
    hasErrorHandling: false,
    hasLoops: false,
    hasConditionals: false
  },
  codeSnippet: "return `${kind}:${name}:${sl}:${sc}-${el}:${ec}`;",
  fileName: "normalizationService.ts"
};

console.log('\n' + '='.repeat(80));
console.log('🧪 SEMANTIC SLICE COMPRESSION DEMO');
console.log('='.repeat(80));

// Calculate sizes
const oldJson = JSON.stringify(mockOldSlice);
const newJson = JSON.stringify(mockNewSlice);
const oldTokens = Math.ceil(oldJson.length / 4);
const newTokens = Math.ceil(newJson.length / 4);

console.log('\n📊 SINGLE SLICE COMPARISON:');
console.log('='.repeat(80));

console.log('\n--- OLD FORMAT (Raw Graph) ---');
console.log(JSON.stringify(mockOldSlice, null, 2).substring(0, 800) + '...');
console.log(`\nTotal chars: ${oldJson.length}`);
console.log(`Estimated tokens: ~${oldTokens}`);

console.log('\n--- NEW FORMAT (Semantic Compressed) ---');
console.log(JSON.stringify(mockNewSlice, null, 2));
console.log(`\nTotal chars: ${newJson.length}`);
console.log(`Estimated tokens: ~${newTokens}`);

// Calculate savings
const savings = oldTokens - newTokens;
const percent = ((savings / oldTokens) * 100).toFixed(1);

console.log('\n' + '='.repeat(80));
console.log('💰 COMPRESSION RESULTS');
console.log('='.repeat(80));
console.log(`   Tokens saved per slice: ${savings} (${percent}%)`);
console.log(`   Compression ratio: ${(oldTokens / newTokens).toFixed(1)}:1`);

// Scale to multiple slices
const numSlices = 15;
const totalOldTokens = oldTokens * numSlices;
const totalNewTokens = newTokens * numSlices;
const totalSavings = totalOldTokens - totalNewTokens;

console.log(`\n📈 AT SCALE (${numSlices} slices):`);
console.log(`   Old format total: ~${totalOldTokens.toLocaleString()} tokens`);
console.log(`   New format total: ~${totalNewTokens.toLocaleString()} tokens`);
console.log(`   Total savings: ~${totalSavings.toLocaleString()} tokens`);
console.log(`   That's ${(totalSavings / 4000).toFixed(1)}x 4K context windows saved!`);

// Show features
console.log('\n' + '='.repeat(80));
console.log('✅ NEW FORMAT FEATURES');
console.log('='.repeat(80));
console.log('   ✓ Actual code snippets (AI sees real code, not node IDs)');
console.log('   ✓ Semantic summary (calls, mutations, async flags)');
console.log('   ✓ Complexity scoring (filter simple functions)');
console.log('   ✓ No raw graph edges (reduces token waste)');
console.log('   ✓ Human-readable structure');

console.log('\n' + '='.repeat(80));
console.log('✅ Demo complete!');
console.log('='.repeat(80) + '\n');
