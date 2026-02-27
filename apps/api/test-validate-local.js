const fs = require('fs');
const path = require('path');

// Load environment variables
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

async function main() {
  console.log('\n' + '='.repeat(80));
  console.log('🔍 FILE VALIDATION & GRAPH BUILDING (NO AI)');
  console.log('='.repeat(80) + '\n');

  const { NormalizationService } = require('./dist/reasoner');
  const { loadValidators, getValidatorInstances } = require('./dist/validators');
  const { runValidators } = require('./dist/orchestrator/runner');

  // Load validators
  console.log('📦 Loading validators...');
  await loadValidators();
  const allValidators = await getValidatorInstances();
  
  // Filter to local-only validators (no network required)
  const localValidators = allValidators.filter(v => {
    const caps = v.manifest?.capabilities || {};
    return !caps.requiresNetwork;
  });
  
  console.log(`   ✓ Loaded ${allValidators.length} total validators`);
  console.log(`   ✓ ${localValidators.length} local validators (no AI):`);
  localValidators.forEach(v => {
    console.log(`      • ${v.manifest?.name || 'unknown'}`);
  });
  console.log('');

  const testFiles = [
    { name: 'test-cross-file-utils.ts', path: path.join(__dirname, '..', '..', 'test-cross-file-utils.ts') },
    { name: 'test-cross-file-main.ts', path: path.join(__dirname, '..', '..', 'test-cross-file-main.ts') },
    { name: 'test-comprehensive-errors.ts', path: path.join(__dirname, '..', '..', 'test-comprehensive-errors.ts') }
  ];

  const normalizationService = new NormalizationService();
  let totalIssues = 0;
  let totalGraphs = 0;

  for (const file of testFiles) {
    if (!fs.existsSync(file.path)) {
      console.log(`⚠️  Skipping ${file.name} - file not found`);
      continue;
    }

    const content = fs.readFileSync(file.path, 'utf-8');
    const lines = content.split('\n').length;

    console.log('─'.repeat(80));
    console.log(`📄 ${file.name} (${lines} lines)`);
    console.log('─'.repeat(80));

    // Build program graph
    console.log('\n🔨 Building program graph...');
    const startGraph = Date.now();
    const graph = await normalizationService.buildProgramGraphFromContent(
      content,
      file.name,
      'typescript'
    );
    const graphTime = Date.now() - startGraph;
    totalGraphs++;

    console.log(`   ✓ Graph built in ${graphTime}ms`);
    console.log(`   📊 Nodes: ${graph.nodes.length}`);
    console.log(`   📊 Edges: ${graph.edges.length}`);
    console.log(`   📊 Functions: ${graph.index?.functions?.length || 0}`);

    // Show node types breakdown
    const nodeTypes = {};
    graph.nodes.forEach(n => {
      nodeTypes[n.kind] = (nodeTypes[n.kind] || 0) + 1;
    });
    console.log('   📋 Node types:', Object.entries(nodeTypes).map(([k, v]) => `${k}: ${v}`).join(', '));

    // Show edge types breakdown  
    const edgeTypes = {};
    graph.edges.forEach(e => {
      edgeTypes[e.kind] = (edgeTypes[e.kind] || 0) + 1;
    });
    console.log('   📋 Edge types:', Object.entries(edgeTypes).map(([k, v]) => `${k}: ${v}`).join(', '));

    // Build slices
    console.log('\n📐 Building program graph slices...');
    const slices = normalizationService.buildLineRangeSlices(graph, 30);
    console.log(`   ✓ Created ${slices.length} slices`);

    slices.forEach((slice, i) => {
      const range = slice.authoritativeRange;
      const nodes = slice.graph?.nodes?.length || 0;
      const edges = slice.graph?.edges?.length || 0;
      console.log(`      Slice ${i + 1}: lines ${range.startLine}-${range.endLine} → ${nodes} nodes, ${edges} edges`);
    });

    // Run local validators
    console.log('\n🔍 Running local validators...');
    const startValidation = Date.now();
    
    const runnerInput = {
      content,
      fileName: file.name,
      language: 'typescript',
      options: { maxIssues: 50 }
    };
    
    const runnerContext = {
      userId: 'test-user',
      privacyMode: 'local-only',
      preferences: { skipArchitectural: true },
      workspaceRoot: path.resolve(process.cwd(), '..', '..')
    };

    const results = await runValidators(localValidators, runnerInput, runnerContext, {
      priorityMode: true,
      layeredMode: true
    });
    
    const validationTime = Date.now() - startValidation;
    
    // Count issues
    const fileIssues = results.reduce((sum, r) => sum + (r.issues?.length || 0), 0);
    totalIssues += fileIssues;

    console.log(`   ✓ Validation completed in ${validationTime}ms`);
    console.log(`   📋 Issues found: ${fileIssues}`);
    
    // Show results per validator
    results.forEach(r => {
      const name = r.metadata?.validatorName || 'unknown';
      const count = r.issues?.length || 0;
      const time = r.metadata?.executionTime || 0;
      console.log(`      • ${name}: ${count} issues (${time}ms)`);
    });

    // Show sample issues
    const allIssues = results.flatMap(r => r.issues || []);
    if (allIssues.length > 0) {
      console.log('\n   Sample issues:');
      allIssues.slice(0, 3).forEach((issue, i) => {
        const line = issue.range?.startLine || '?';
        const severity = issue.severity || 'unknown';
        const msg = issue.message?.substring(0, 50) || 'No message';
        console.log(`      ${i + 1}. [${severity}] Line ${line}: ${msg}${issue.message?.length > 50 ? '...' : ''}`);
      });
      if (allIssues.length > 3) {
        console.log(`      ... and ${allIssues.length - 3} more issues`);
      }
    }

    console.log('\n');
  }

  console.log('='.repeat(80));
  console.log('✅ VALIDATION COMPLETE');
  console.log('='.repeat(80));
  console.log(`   📊 Total files processed: ${totalGraphs}`);
  console.log(`   📊 Total issues found: ${totalIssues}`);
  console.log(`   📊 Total validators used: ${localValidators.length}`);
  console.log(`   🚫 AI calls made: 0 (local-only mode)`);
  console.log('='.repeat(80) + '\n');
}

main().catch(err => {
  console.error('\n❌ Test failed:', err.message);
  console.error(err.stack);
  process.exit(1);
});
