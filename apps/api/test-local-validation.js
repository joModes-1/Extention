const fs = require('fs');
const path = require('path');

// Load environment variables
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

// Disable AI to run local-only validation
process.env.SKIP_AI_VALIDATORS = 'true';
process.env.VALIDATOR_TIMEOUT_MS = '30000';

async function main() {
  console.log('\n' + '='.repeat(80));
  console.log('🔍 LOCAL VALIDATION TEST - Building Program Graphs (NO AI)');
  console.log('='.repeat(80) + '\n');

  const { orchestrateValidation } = require('./dist/orchestrator');
  const { NormalizationService } = require('./dist/reasoner');

  const testFiles = [
    { name: 'test-cross-file-utils.ts', path: path.join(__dirname, '..', '..', 'test-cross-file-utils.ts') },
    { name: 'test-cross-file-main.ts', path: path.join(__dirname, '..', '..', 'test-cross-file-main.ts') },
    { name: 'test-comprehensive-errors.ts', path: path.join(__dirname, '..', '..', 'test-comprehensive-errors.ts') }
  ];

  const normalizationService = new NormalizationService();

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

    console.log(`   ✓ Graph built in ${graphTime}ms`);
    console.log(`   📊 Nodes: ${graph.nodes.length}`);
    console.log(`   📊 Edges: ${graph.edges.length}`);
    console.log(`   📊 Functions: ${graph.index?.functions?.length || 0}`);

    // Build slices
    console.log('\n📐 Building program graph slices...');
    const slices = normalizationService.buildLineRangeSlices(graph, 30);
    console.log(`   ✓ Created ${slices.length} slices`);

    slices.slice(0, 3).forEach((slice, i) => {
      const range = slice.authoritativeRange;
      const nodes = slice.graph?.nodes?.length || 0;
      const edges = slice.graph?.edges?.length || 0;
      console.log(`      Slice ${i + 1}: lines ${range.startLine}-${range.endLine} → ${nodes} nodes, ${edges} edges`);
    });
    if (slices.length > 3) {
      console.log(`      ... and ${slices.length - 3} more slices`);
    }

    // Run validation through orchestrator (local validators only, no AI)
    console.log('\n🔍 Running local validators (ESLint, TypeScript, Pattern)...');
    const startValidation = Date.now();
    const result = await orchestrateValidation({
      content,
      fileName: file.name,
      language: 'typescript',
      userId: 'test-user',
      userPlan: 'free',
      mode: 'sync',
      preferences: {
        privacyMode: 'local-only', // Prevents AI calls
        skipArchitectural: true
      }
    });
    const validationTime = Date.now() - startValidation;

    console.log(`   ✓ Validation completed in ${validationTime}ms`);
    console.log(`   📋 Issues found: ${result.issues?.length || 0}`);
    console.log(`   📋 Status: ${result.status || 'unknown'}`);

    if (result.issues && result.issues.length > 0) {
      console.log('\n   Top 5 issues:');
      result.issues.slice(0, 5).forEach((issue, i) => {
        const line = issue.range?.startLine || '?';
        const severity = issue.severity || 'unknown';
        const source = issue.source || 'unknown';
        const msg = issue.message?.substring(0, 60) || 'No message';
        console.log(`      ${i + 1}. [${severity}] Line ${line} (${source}): ${msg}${issue.message?.length > 60 ? '...' : ''}`);
      });
    }

    console.log('\n');
  }

  console.log('='.repeat(80));
  console.log('✅ LOCAL VALIDATION COMPLETE - All graphs built, no AI calls made');
  console.log('='.repeat(80) + '\n');
}

main().catch(err => {
  console.error('\n❌ Test failed:', err.message);
  console.error(err.stack);
  process.exit(1);
});
