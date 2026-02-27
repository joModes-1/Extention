const fs = require('fs');
const path = require('path');

// Load environment variables
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

async function testRealClaude() {
  console.log('\n' + '='.repeat(80));
  console.log('🧪 TESTING REAL ANTHROPIC CLAUDE API');
  console.log('='.repeat(80) + '\n');
  
  // Check for API key
  if (!process.env.ANTHROPIC_API_KEY) {
    console.log('❌ ANTHROPIC_API_KEY not set in .env file');
    console.log('   Add this line to your .env file:');
    console.log('   ANTHROPIC_API_KEY=your_api_key_here\n');
    process.exit(1);
  }
  
  console.log('✅ ANTHROPIC_API_KEY found');
  console.log(`   Model: ${process.env.ANTHROPIC_MODEL || 'claude-3-sonnet-20240229'}\n`);
  
  // Load the validator
  const AnthropicClaudeValidator = require('../../packages/validators/code/claude/index.js');
  const validator = new AnthropicClaudeValidator();
  
  // Load test file
  const testFile = path.join(__dirname, '..', '..', 'test-cross-file-main.ts');
  const content = fs.readFileSync(testFile, 'utf-8');
  
  console.log('📄 Test file loaded:');
  console.log(`   File: test-cross-file-main.ts`);
  console.log(`   Lines: ${content.split('\n').length}`);
  console.log(`   Characters: ${content.length}\n`);
  
  // Build context with slices
  const { NormalizationService } = require('./dist/reasoner');
  const normalizationService = new NormalizationService();
  
  console.log('🔨 Building program graph...');
  const programGraph = await normalizationService.buildProgramGraphFromContent(
    content,
    'test-cross-file-main.ts',
    'typescript'
  );
  
  console.log(`   Nodes: ${programGraph.nodes.length}`);
  console.log(`   Edges: ${programGraph.edges.length}`);
  console.log(`   Functions: ${programGraph.index.functions.length}\n`);
  
  console.log('🍰 Building slices...');
  const comprehensiveSlices = normalizationService.buildLineRangeSlices(programGraph, 15);
  console.log(`   Slices created: ${comprehensiveSlices.length}\n`);
  
  const context = {
    privacyMode: 'standard',
    programGraphSummary: normalizationService.buildProgramGraphSummary(programGraph),
    programGraph,
    programGraphSlices: comprehensiveSlices,
    collaborativeMode: true
  };
  
  const input = {
    content,
    fileName: 'test-cross-file-main.ts',
    language: 'typescript'
  };
  
  console.log('🚀 Running REAL Claude validation...\n');
  const startTime = Date.now();
  
  try {
    const result = await validator.validate(input, context);
    
    const duration = Date.now() - startTime;
    
    console.log('='.repeat(80));
    console.log('✅ CLAUDE VALIDATION COMPLETE');
    console.log('='.repeat(80));
    console.log(`\n⏱️  Duration: ${duration}ms`);
    console.log(`📊 Status: ${result.status}`);
    
    if (result.metadata) {
      console.log(`\n💰 Token Usage (REAL):`);
      console.log(`   Input Tokens: ${result.metadata.inputTokens?.toLocaleString() || 'N/A'}`);
      console.log(`   Output Tokens: ${result.metadata.outputTokens?.toLocaleString() || 'N/A'}`);
      console.log(`   Total Tokens: ${result.metadata.tokensUsed?.toLocaleString() || 'N/A'}`);
      console.log(`   Cost Estimate: $${result.metadata.costEstimate?.toFixed(4) || 'N/A'}`);
      console.log(`   Model: ${result.metadata.model}`);
      console.log(`   Is Real Claude: ✅ ${result.metadata.isRealClaude ? 'YES' : 'NO'}`);
    }
    
    console.log(`\n🐛 Issues Found: ${result.issues?.length || 0}`);
    
    if (result.issues && result.issues.length > 0) {
      console.log('\n📋 Sample Issues:');
      result.issues.slice(0, 5).forEach((issue, i) => {
        console.log(`\n   ${i + 1}. [${issue.severity?.toUpperCase()}] ${issue.message?.substring(0, 80)}...`);
        console.log(`      Line: ${issue.range?.startLine}`);
        console.log(`      Source: ${issue.source}`);
        console.log(`      Tags: ${issue.tags?.join(', ')}`);
      });
    }
    
    console.log('\n' + '='.repeat(80));
    console.log('✅ TEST COMPLETE - This used REAL Anthropic Claude API');
    console.log('='.repeat(80) + '\n');
    
  } catch (error) {
    console.error('\n❌ Error running Claude validation:', error);
    process.exit(1);
  }
}

testRealClaude().catch(err => {
  console.error('\n❌ Test failed:', err);
  process.exit(1);
});
