const axios = require('axios');

async function testAIConsensus() {
  console.log('🤖 Testing AI Collaborative Consensus System');
  console.log('=' .repeat(60));
  
  const testCode = `
function buggyFunction() {
  let x = 5
  console.log(y) // undefined variable
  if (x = 10) { // assignment in condition
    return true
  }
  return false;;  // extra semicolon
}

let unusedVar = "never used"
buggyFunction()
`;

  try {
    console.log('📝 Test Code:');
    console.log(testCode);
    
    console.log('\n🔄 Running Sequential AI Collaborative Validation...');
    console.log('   Expected: Layer 1 (ESLint) → Layer 2 (Patterns) → Layer 3 (AI Consensus)');
    console.log('   Layer 3: OpenAI + Claude + Gemini collaborate → Pick best solution');
    
    const response = await axios.post('http://localhost:3000/api/v1/validate/sync', {
      content: testCode,
      fileName: 'test-consensus.js',
      language: 'javascript',
      sequential: true,  // ✨ Enable sequential mode
      autoFix: true,     // ✨ Enable auto-fixing
      preferences: { 
        privacyMode: 'third-party-allowed', // Allow Layer 3 AI
        maxIssues: 50
      }
    }, {
      headers: { 
        'X-API-Key': 'test-api-key',
        'Content-Type': 'application/json'
      }
    });

    const result = response.data.data || response.data;
    
    console.log('\n✅ AI Collaborative Consensus Results:');
    console.log('   Issues found:', result.issues?.length || 0);
    console.log('   Execution time:', result.stats?.latencyMs || 0, 'ms');
    console.log('   Validators run:', result.stats?.validatorsRun || []);
    console.log('   Cost estimate: $', result.stats?.costEstimate || 0);
    console.log('   Confidence:', ((result.stats?.confidence || 0) * 100).toFixed(1) + '%');
    
    // Check if all 3 AI models participated
    const validators = result.stats?.validatorsRun || [];
    const aiValidators = validators.filter(v => 
      v.includes('openai') || v.includes('claude') || v.includes('gemini')
    );
    
    console.log('\n🤖 AI Models Participation:');
    console.log('   Total AI models:', aiValidators.length);
    console.log('   Models used:', aiValidators.join(', '));
    
    if (aiValidators.length >= 2) {
      console.log('   ✅ AI Collaborative Consensus: ACTIVE');
      console.log('   🏆 Multiple AI models collaborated to find best solution');
    } else if (aiValidators.length === 1) {
      console.log('   ⚠️ Single AI model used (partial consensus)');
    } else {
      console.log('   ❌ No AI models used (Layer 3 not activated)');
    }
    
    if (result.issues && result.issues.length > 0) {
      console.log('\n🐛 Issues detected by AI consensus:');
      result.issues.forEach((issue, i) => {
        console.log(`   ${i+1}. [${issue.severity}] ${issue.message}`);
        console.log(`      Source: ${issue.source} | Line: ${issue.range?.startLine} | Confidence: ${(issue.confidence * 100).toFixed(0)}%`);
        if (issue.suggestedFix) {
          console.log(`      Fix: ${issue.suggestedFix.description}`);
        }
      });
    }

    // Check for sequential processing evidence
    if (result.metadata?.sequentialVersions) {
      console.log('\n🔄 Sequential Processing Evidence:');
      console.log(`   Code versions: ${result.metadata.sequentialVersions.length}`);
      console.log('   ✅ Layer 1→Fix→Layer 2→Fix→Layer 3→AI Consensus flow detected');
    }

    console.log('\n🎯 Expected AI Consensus Flow:');
    console.log('   1. Layer 1 (ESLint): Fix syntax → Apply fixes → Updated code');
    console.log('   2. Layer 2 (Patterns): Fix patterns → Apply fixes → Enhanced code');
    console.log('   3. Layer 3 (AI Consensus):');
    console.log('      • OpenAI analyzes remaining issues → Suggests solution');
    console.log('      • Claude analyzes remaining issues → Suggests solution');
    console.log('      • Gemini analyzes remaining issues → Suggests solution');
    console.log('      • Consensus algorithm picks BEST solution');
    console.log('      • AutoFixEngine applies winning solution → Production code');

  } catch (error) {
    console.error('❌ AI Consensus test failed:', error.response?.data || error.message);
    
    if (error.response?.status === 500) {
      console.log('\n🔍 Possible issues:');
      console.log('   • AI API keys not configured properly');
      console.log('   • Validators not loading correctly');
      console.log('   • Sequential mode not working');
    }
  }

  console.log('\n' + '='.repeat(60));
  console.log('🎯 AI COLLABORATIVE CONSENSUS TEST COMPLETE');
  console.log('This tests the full Layer 3: OpenAI + Claude + Gemini collaboration! 🚀');
}

testAIConsensus();
