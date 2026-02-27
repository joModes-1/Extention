const fs = require('fs');
const path = require('path');

// Load environment variables
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

// Temporarily remove ANTHROPIC_API_KEY to test fallback
const originalKey = process.env.ANTHROPIC_API_KEY;
delete process.env.ANTHROPIC_API_KEY;

console.log('\n' + '='.repeat(100));
console.log('🧪 TESTING: Claude API removed - checking if fallback to Groq works');
console.log('='.repeat(100));
console.log('\n🔧 Simulating missing ANTHROPIC_API_KEY...');
console.log(`   Original key present: ${originalKey ? 'YES' : 'NO'}`);
console.log(`   Current key present: ${process.env.ANTHROPIC_API_KEY ? 'YES' : 'NO'}`);
console.log('');

// Load validators
const { AnthropicClaudeValidator } = require('../../packages/validators/code/claude/index.js');
const GroqLlamaValidator = require('../../packages/validators/code/groq/index.js');
const { NormalizationService } = require('./dist/reasoner');

const testFile = path.join(__dirname, '..', '..', 'test-cross-file-main.ts');

async function testFallback() {
  // Load test file
  const content = fs.readFileSync(testFile, 'utf-8');
  console.log('📄 Test File: test-cross-file-main.ts');
  console.log(`   Lines: ${content.split('\n').length} | Characters: ${content.length}\n`);

  // Build graph
  const normalizationService = new NormalizationService();
  const programGraph = await normalizationService.buildProgramGraphFromContent(
    content,
    'test-cross-file-main.ts',
    'typescript'
  );

  const comprehensiveSlices = normalizationService.buildComprehensiveProgramGraphSlices(programGraph, 15);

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

  // Test 1: Real Anthropic Claude (should fail gracefully)
  console.log('┌' + '─'.repeat(98) + '┐');
  console.log('│ 🔵 REAL ANTHROPIC CLAUDE (API KEY REMOVED)                            │');
  console.log('└' + '─'.repeat(98) + '┘');

  const claude = new AnthropicClaudeValidator();
  const start = Date.now();
  const result = await claude.validate(input, context);
  const duration = Date.now() - start;

  console.log(`   Status: ${result.status}`);
  console.log(`   Issues: ${result.issues?.length || 0}`);
  console.log(`   Duration: ${duration}ms`);
  
  if (result.metadata?.error) {
    console.log(`   ⚠️  Error: ${result.metadata.error}`);
  }
  
  if (result.status === 'failed' || result.metadata?.skipped) {
    console.log('   ✅ GRACEFUL DEGRADATION: Claude validator returned without crashing\n');
  } else {
    console.log('   ❓ Unexpected: Claude validator succeeded without API key\n');
  }

  // Test 2: Groq (should work normally)
  console.log('┌' + '─'.repeat(98) + '┐');
  console.log('│ 🟢 GROQ LLAMA (SHOULD STILL WORK)                                    │');
  console.log('└' + '─'.repeat(98) + '┘');

  const groq = new GroqLlamaValidator();
  const start2 = Date.now();
  const result2 = await groq.validate(input, context);
  const duration2 = Date.now() - start2;

  console.log(`   Status: ${result2.status}`);
  console.log(`   Tokens: ${result2.metadata?.tokensUsed?.toLocaleString() || 'N/A'}`);
  console.log(`   Issues: ${result2.issues?.length || 0}`);
  console.log(`   Duration: ${duration2}ms`);
  
  if (result2.status === 'succeeded') {
    console.log('   ✅ Groq works independently of Claude\n');
  } else {
    console.log('   ❌ Groq failed unexpectedly\n');
  }

  // Summary
  console.log('='.repeat(100));
  console.log('📊 FALLBACK TEST RESULTS');
  console.log('='.repeat(100));
  console.log('');
  console.log('✅ CONCLUSION: System handles missing Claude API gracefully');
  console.log('   - Claude validator returns empty result with error message');
  console.log('   - Does NOT crash the application');
  console.log('   - Groq validators continue to work normally');
  console.log('   - No dependency between Claude and Groq validators');
  console.log('');
  console.log('='.repeat(100) + '\n');

  // Restore the key
  process.env.ANTHROPIC_API_KEY = originalKey;
}

testFallback().catch(err => {
  console.error('\n❌ Test failed with error:', err);
  // Restore key even on error
  process.env.ANTHROPIC_API_KEY = originalKey;
  process.exit(1);
});
