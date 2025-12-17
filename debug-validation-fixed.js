const axios = require('axios');

async function debugValidationFixed() {
  console.log('🔍 DEBUGGING WITH SYNTACTICALLY VALID CODE');
  console.log('=' .repeat(50));
  
  try {
    // Fixed code - syntactically valid but with logical errors
    const validCode = `
function testFunction() {
  let x = 5;
  console.log(y); // undefined variable - should trigger no-undef
  if (x = 10) {   // assignment in condition - should trigger no-cond-assign
    console.log("test");
    return true;
  }
  console.log("unreachable after return"); // should trigger no-unreachable
  return false;
}

// More issues
let unusedVar = "never used"; // should trigger no-unused-vars
testFunction();;              // extra semicolon - should trigger no-extra-semi
`;

    console.log('📝 Testing with syntactically valid code with logical errors...');
    
    const response = await axios.post('http://localhost:3000/api/v1/validate/sync', {
      content: validCode,
      fileName: 'debug-fixed.js',
      language: 'javascript',
      preferences: { 
        privacyMode: 'local-only',
        maxIssues: 100 
      }
    }, {
      headers: { 
        'X-API-Key': 'test-api-key', 
        'Content-Type': 'application/json' 
      }
    });

    const result = response.data.data || response.data;
    console.log('\\n✅ RESULTS:');
    console.log('- Issues found:', result.issues?.length || 0);
    console.log('- Execution time:', result.stats?.latencyMs || 0, 'ms');
    console.log('- Validators run:', result.stats?.validatorsRun || []);
    
    if (result.issues && result.issues.length > 0) {
      console.log('\\n🐛 ISSUES DETECTED:');
      result.issues.forEach((issue, i) => {
        console.log(`${i+1}. [${issue.severity}] ${issue.message}`);
        console.log(`   Rule: ${issue.ruleId || 'unknown'} | Line: ${issue.range?.startLine}`);
      });
    }

  } catch (error) {
    console.error('❌ Debug failed:', error.response?.data || error.message);
  }
}

debugValidationFixed();
