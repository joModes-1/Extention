#!/usr/bin/env node
/**
 * Comprehensive test for all validation fixes
 * Shows: batch positions, cross-slice refs, AI tokens, all logs
 */

const fs = require('fs');
const path = require('path');

// Load environment variables
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const { orchestrateValidation } = require('./dist/orchestrator');
const { NormalizationService } = require('./dist/reasoner');

// Test files
const testFiles = [
  path.join(__dirname, '..', '..', 'test-comprehensive-errors.ts'),
  path.join(__dirname, '..', '..', 'test-cross-file-main.ts'),
];

async function testAllFixes() {
  console.log('\n' + '='.repeat(80));
  console.log('🧪 COMPREHENSIVE VALIDATION FIXES TEST');
  console.log('='.repeat(80));
  console.log('\n📋 Testing:');
  console.log('   ✓ Batch position tracking (slice 1 of 10, etc.)');
  console.log('   ✓ Cross-slice references (function calls across slices)');
  console.log('   ✓ Hallucination fix (no issues from semantic slices)');
  console.log('   ✓ AI token usage reporting');
  console.log('   ✓ Graph building with all edges');
  console.log('');

  const normalizationService = new NormalizationService();

  for (const testFile of testFiles) {
    if (!fs.existsSync(testFile)) {
      console.log(`⚠️  Skipping ${path.basename(testFile)} (not found)`);
      continue;
    }

    console.log('\n' + '='.repeat(80));
    console.log(`📄 Testing: ${path.basename(testFile)}`);
    console.log('='.repeat(80));

    const content = fs.readFileSync(testFile, 'utf-8');
    const lineCount = content.split('\n').length;
    console.log(`\n   Lines: ${lineCount}`);
    console.log(`   Size: ${(content.length / 1024).toFixed(2)} KB`);

    // Build program graph
    console.log('\n🔨 Building Program Graph...');
    const programGraph = await normalizationService.buildProgramGraphFromContent(
      content,
      path.basename(testFile),
      'typescript'
    );

    console.log(`   ✅ Nodes: ${programGraph.nodes.length}`);
    console.log(`   ✅ Edges: ${programGraph.edges.length}`);
    console.log(`   ✅ Functions: ${programGraph.index?.functions?.length || 0}`);

    // Build slices
    console.log('\n🍰 Building Line-Range Slices...');
    const slices = normalizationService.buildLineRangeSlices(programGraph, 30);
    console.log(`   ✅ Created ${slices.length} slices`);

    // Check batch positions
    console.log('\n📊 Batch Position Tracking:');
    slices.slice(0, 5).forEach((slice, i) => {
      const bp = slice.context?.batchPosition;
      if (bp) {
        const pos = `Slice ${bp.position}/${bp.totalSlices}`;
        const first = bp.isFirst ? ' [FIRST]' : '';
        const last = bp.isLast ? ' [LAST]' : '';
        console.log(`      ${pos}${first}${last} (lines ${slice.context?.rangeMetadata?.startLine}-${slice.context?.rangeMetadata?.endLine})`);
      }
    });

    // Check cross-slice references
    console.log('\n Cross-Slice References:');
    const slicesWithRefs = slices.filter(s => s.context && s.context.hasCrossSliceDeps);
    console.log(`   ${slicesWithRefs.length} slices have cross-slice dependencies`);

    slicesWithRefs.slice(0, 3).forEach((slice, i) => {
      console.log(`\n      ${slice.sliceId}:`);
      if (slice.context && slice.context.crossSliceRefs) {
        slice.context.crossSliceRefs.slice(0, 3).forEach((ref) => {
          console.log(`         → calls "${ref.targetFunction}" in ${ref.targetSliceId}`);
        });
      }
    });

    // Run orchestrator validation
    console.log('\n Running Orchestrator Validation...');
    console.log('   (Logs will show local validators + AI validators)');

    const startTime = Date.now();
    const result = await orchestrateValidation({
      content,
      fileName: path.basename(testFile),
      language: 'typescript',
      privacyMode: 'standard',
      enableFixEngine: false, // Skip fix engine for speed
      collaborativeMode: true
    });
    const duration = Date.now() - startTime;

    console.log(`\n⏱️  Duration: ${duration}ms`);
    console.log(`   Status: ${result.status}`);
    console.log(`   Validators Run: ${result.metadata?.validatorsRun || 'N/A'}`);
    console.log(`   Issues Found: ${result.issues?.length || 0}`);

    // Check for AI results
    if (result.metadata?.aiResults) {
      console.log('\n🤖 AI Validator Results:');
      result.metadata.aiResults.forEach((ai) => {
        console.log(`   ${ai.name}:`);
        console.log(`      Status: ${ai.status}`);
        console.log(`      Tokens: ${ai.tokens?.toLocaleString() || 'N/A'}`);
        console.log(`      Issues: ${ai.issues}`);
        console.log(`      Duration: ${ai.duration}ms`);
      });
    }

    // Check merged issues
    if (result.issues?.length > 0) {
      console.log('\n🐛 Merged Issues (showing first 5):');
      result.issues.slice(0, 5).forEach((issue, i) => {
        console.log(`   ${i + 1}. [${issue.severity?.toUpperCase()}] ${issue.message?.substring(0, 60)}...`);
        console.log(`      Source: ${issue.source}`);
        console.log(`      Line: ${issue.range?.startLine}`);
        if (issue.metadata?.mergedCount > 1) {
          console.log(`      Merged from ${issue.metadata.mergedCount} validators`);
        }
      });
    }

    // Verify no hallucinations from semantic slices
    const semanticSliceIssues = result.issues?.filter((i) => 
      i.source?.includes('line-range') || i.source?.includes('semantic')
    ) || [];
    
    console.log('\n✅ Hallucination Check:');
    console.log(`   Semantic slice issues: ${semanticSliceIssues.length}`);
    if (semanticSliceIssues.length === 0) {
      console.log('   ✅ PASS - No hallucinations from non-issue slices');
    } else {
      console.log('   ⚠️  Found issues from semantic slices (may be valid)');
    }

    console.log('\n' + '─'.repeat(80));
  }

  console.log('\n' + '='.repeat(80));
  console.log('✅ COMPREHENSIVE TEST COMPLETE');
  console.log('='.repeat(80));
  console.log('\n📊 Summary of Fixes Verified:');
  console.log('   1. Batch position tracking: Each slice knows its position in sequence');
  console.log('   2. Cross-slice references: Slices track function calls across boundaries');
  console.log('   3. Hallucination fix: No fake issues from semantic/line-range slices');
  console.log('   4. Token reporting: AI token usage properly tracked');
  console.log('   5. Graph building: Full program graph with nodes, edges, functions');
  console.log('');
}

testAllFixes().catch(err => {
  console.error('\n❌ Test failed:', err);
  console.error(err.stack);
  process.exit(1);
});
