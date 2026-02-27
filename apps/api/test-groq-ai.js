const fs = require('fs');
const path = require('path');

// Load environment variables
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

async function testGroqAI() {
  console.log('\n' + '='.repeat(80));
  console.log('🧪 TESTING GROQ AI VALIDATION');
  console.log('='.repeat(80) + '\n');
  
  // Check for API key
  if (!process.env.GROQ_API_KEY) {
    console.log('❌ GROQ_API_KEY not set in .env file');
    process.exit(1);
  }
  
  console.log('✅ GROQ_API_KEY found\n');
  
  // Load OpenAI validator (Groq uses OpenAI-compatible API)
  const OpenAIGPTValidator = require('../../packages/validators/code/openai/index.js');
  
  // Create validator with Groq config
  const validator = new OpenAIGPTValidator({
    apiKey: process.env.GROQ_API_KEY,
    model: 'llama-3.3-70b-versatile',
    baseURL: 'https://api.groq.com/openai/v1',
    maxTokens: 2000,
    temperature: 0.3
  });
  
  // Load test file
  const testFile = path.join(__dirname, '..', '..', 'test-comprehensive-errors.ts');
  const content = fs.readFileSync(testFile, 'utf-8');
  
  console.log('📄 Test file loaded:');
  console.log(`   File: test-comprehensive-errors.ts`);
  console.log(`   Lines: ${content.split('\n').length}\n`);
  
  // Build context with slices
  const { NormalizationService } = require('./dist/reasoner');
  const normalizationService = new NormalizationService();
  
  console.log('🔨 Building program graph...');
  const programGraph = await normalizationService.buildProgramGraphFromContent(
    content,
    'test-comprehensive-errors.ts',
    'typescript'
  );
  
  console.log(`   Nodes: ${programGraph.nodes.length}`);
  console.log(`   Edges: ${programGraph.edges.length}\n`);
  
  console.log('🍰 Building slices...');
  const slices = normalizationService.buildLineRangeSlices(programGraph, 30);
  console.log(`   Slices created: ${slices.length}\n`);
  
  const context = {
    privacyMode: 'standard',
    programGraphSummary: normalizationService.buildProgramGraphSummary(programGraph),
    programGraph,
    programGraphSlices: slices,
    collaborativeMode: true
  };
  
  const input = {
    content,
    fileName: 'test-comprehensive-errors.ts',
    language: 'typescript'
  };
  
  console.log('🚀 Running Groq AI validation...\n');
  const startTime = Date.now();
  
  try {
    const result = await validator.validate(input, context);
    const duration = Date.now() - startTime;
    
    console.log('='.repeat(80));
    console.log('✅ GROQ AI VALIDATION COMPLETE');
    console.log('='.repeat(80));
    console.log(`\n⏱️  Duration: ${duration}ms`);
    console.log(`📊 Status: ${result.status}`);
    
    if (result.metadata) {
      console.log(`\n💰 Token Usage:`);
      console.log(`   Input Tokens: ${result.metadata.inputTokens?.toLocaleString() || 'N/A'}`);
      console.log(`   Output Tokens: ${result.metadata.outputTokens?.toLocaleString() || 'N/A'}`);
      console.log(`   Total Tokens: ${result.metadata.tokensUsed?.toLocaleString() || 'N/A'}`);
      console.log(`   Cost Estimate: $${result.metadata.costEstimate?.toFixed(4) || 'N/A'}`);
      console.log(`   Model: ${result.metadata.model || 'llama-3.3-70b-versatile'}`);
    }
    
    console.log(`\n🐛 Issues Found: ${result.issues?.length || 0}`);
    
    if (result.issues && result.issues.length > 0) {
      console.log('\n📋 Sample Issues:');
      result.issues.slice(0, 5).forEach((issue, i) => {
        console.log(`\n   ${i + 1}. [${issue.severity?.toUpperCase()}] ${issue.message?.substring(0, 80)}...`);
        console.log(`      Line: ${issue.range?.startLine}`);
        console.log(`      Source: ${issue.source}`);
      });
    }
    
    console.log('\n' + '='.repeat(80));
    console.log('✅ TEST COMPLETE - Used Groq AI (llama-3.3-70b)');
    console.log('='.repeat(80) + '\n');
    
  } catch (error) {
    console.error('\n❌ Error running Groq validation:', error.message);
    console.error(error.stack);
    process.exit(1);
  }
}

testGroqAI().catch(err => {
  console.error('\n❌ Test failed:', err);
  process.exit(1);
});
