const fs = require('fs');
const path = require('path');

// Load environment variables from .env file
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

async function main() {
  console.log('\n=== GRAPH TRUNCATION FIXES TEST ===\n');
  
  // Enable debug mode
  process.env.DEBUG_PROGRAM_GRAPH = 'true';
  process.env.VALIDATOR_TIMEOUT_MS = '0';
  process.env.GROQ_API_KEY = process.env.GROQ_API_KEY || 'test-key';
  
  const { loadValidators, getValidatorInstances } = require('./dist/validators');
  const { runValidators } = require('./dist/orchestrator/runner');
  
  console.log('1. Loading validators...');
  await loadValidators();
  const validators = await getValidatorInstances();
  console.log(`   ✓ Loaded ${validators.length} validators`);
  
  // Read test file
  const testFilePath = path.join(__dirname, '..', '..', 'test-200lines.ts');
  const content = fs.readFileSync(testFilePath, 'utf-8');
  const lineCount = content.split('\n').length;
  console.log(`2. Test file: ${lineCount} lines`);
  
  // Prepare input
  const input = {
    content,
    fileName: 'test-200lines.ts',
    language: 'typescript'
  };
  
  const context = {
    privacyMode: 'standard',
    workspaceRoot: __dirname
  };
  
  console.log('3. Running validation with layeredMode=true...');
  console.log('   (This should use graph slices, NOT full graph)\n');
  
  const startTime = Date.now();
  const results = await runValidators(validators, input, context, {
    layeredMode: true,
    userPlan: 'pro'  // Enable AI layer
  });
  const duration = Date.now() - startTime;
  
  console.log('\n=== RESULTS ANALYSIS ===\n');
  
  // Analyze each validator result
  let totalTokens = 0;
  let totalIssues = 0;
  let aiValidators = [];
  
  for (const result of results) {
    const md = result.metadata || {};
    const name = md.validatorName || 'unknown';
    const issueCount = (result.issues || []).length;
    const tokens = md.tokensUsed || 0;
    
    totalIssues += issueCount;
    if (tokens > 0) {
      totalTokens += tokens;
      aiValidators.push({
        name,
        tokens,
        issues: issueCount,
        model: md.model
      });
    }
    
    console.log(`Validator: ${name}`);
    console.log(`  Issues: ${issueCount}`);
    if (tokens > 0) {
      console.log(`  Tokens: ${tokens.toLocaleString()}`);
      console.log(`  Model: ${md.model || 'N/A'}`);
    }
    if (md.error) {
      console.log(`  ERROR: ${md.error}`);
    }
    console.log('');
  }
  
  console.log('=== TOKEN USAGE SUMMARY ===');
  console.log(`Total validators: ${results.length}`);
  console.log(`AI validators: ${aiValidators.length}`);
  console.log(`Total issues found: ${totalIssues}`);
  console.log(`Total tokens used: ${totalTokens.toLocaleString()}`);
  console.log(`Duration: ${duration}ms`);
  
  if (aiValidators.length > 0) {
    const avgTokens = totalTokens / aiValidators.length;
    console.log(`\nAverage tokens per AI validator: ${avgTokens.toLocaleString()}`);
    
    // Check if token usage is reasonable (should be <10K after fixes)
    if (avgTokens > 15000) {
      console.log('\n⚠️ WARNING: Token usage is HIGH (>15K)');
      console.log('   Graph truncation may not be working correctly');
    } else if (avgTokens < 10000) {
      console.log('\n✅ SUCCESS: Token usage is LOW (<10K)');
      console.log('   Graph truncation is working correctly');
    }
    
    console.log('\n=== AI VALIDATOR DETAILS ===');
    aiValidators.forEach(v => {
      console.log(`${v.name}:`);
      console.log(`  Model: ${v.model}`);
      console.log(`  Tokens: ${v.tokens.toLocaleString()}`);
      console.log(`  Issues: ${v.issues}`);
    });
  }
  
  console.log('\n=== TEST COMPLETE ===\n');
}

main().catch(err => {
  console.error('Test failed:', err);
  process.exit(1);
});
