const axios = require('axios');

async function testSequentialValidation() {
  console.log('🧪 Testing Sequential Layer 1→Fix→Layer 2→Fix→Layer 3→Rewrite');
  console.log('=' .repeat(60));
  
  const buggyCode = `
function testFunction() {
  let x = 5
  console.log(y) // undefined variable
  if (x = 10) { // assignment in condition
    return true
  }
  return false;;  // extra semicolon
}

let unusedVar = "never used"
testFunction()
`;

  try {
    console.log('📝 Original code:');
    console.log(buggyCode);
    
    console.log('\n🔄 Running sequential validation...');
    
    const response = await axios.post('http://localhost:3000/api/v1/validate/sync', {
      content: buggyCode,
      fileName: 'test-sequential.js',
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
    
    console.log('\n✅ Sequential validation complete!');
    console.log('📊 Results:');
    console.log('   Issues found:', result.issues?.length || 0);
    console.log('   Execution time:', result.stats?.latencyMs || 0, 'ms');
    console.log('   Validators run:', result.stats?.validatorsRun || []);
    console.log('   Cost estimate: $', result.stats?.costEstimate || 0);
    
    if (result.issues && result.issues.length > 0) {
      console.log('\n🐛 Issues detected:');
      result.issues.forEach((issue, i) => {
        console.log(`   ${i+1}. [${issue.severity}] ${issue.message}`);
        console.log(`      Rule: ${issue.ruleId} | Line: ${issue.range?.startLine}`);
        if (issue.suggestedFix) {
          console.log(`      Fix: ${issue.suggestedFix.description}`);
        }
      });
    }

    console.log('\n🎯 Expected Flow:');
    console.log('   1. Layer 1 (ESLint) → Fix syntax issues → Update code');
    console.log('   2. Layer 2 (Patterns) → Fix pattern issues → Update code');
    console.log('   3. Layer 3 (AI) → Generate production-ready rewrite → Final code');
    console.log('\n🚀 Sequential validation transforms AI-generated code into production-ready code!');

  } catch (error) {
    console.error('❌ Test failed:', error.response?.data || error.message);
  }
}

testSequentialValidation();
