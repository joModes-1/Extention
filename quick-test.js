const axios = require('axios');

const testCode = `function testFunction() {
  let x = 10;
  console.log(y); // undefined variable
  if (x = 5) { // assignment in condition
    return true;
  }
  return false;
  console.log('unreachable'); // unreachable code
}`;

async function testValidation() {
  try {
    console.log('🧪 Testing manual validation with problematic code...');
    
    const response = await axios.post('http://localhost:3000/api/v1/validate/sync', {
      content: testCode,
      fileName: 'test.js',
      language: 'javascript',
      preferences: { 
        privacyMode: 'local-only', 
        maxIssues: 50 
      }
    }, {
      headers: { 
        'X-API-Key': 'test-api-key', 
        'Content-Type': 'application/json' 
      }
    });

    const result = response.data;
    console.log('✅ Response received!');
    console.log('📊 Issues found:', result.issues?.length || 0);
    console.log('⏱️ Execution time:', result.stats?.latencyMs || 0, 'ms');
    
    if (result.issues && result.issues.length > 0) {
      console.log('\n🔍 Issues details:');
      result.issues.forEach((issue, i) => {
        console.log(`  ${i+1}. ${issue.message}`);
        console.log(`     Rule: ${issue.ruleId || 'unknown'}`);
        console.log(`     Severity: ${issue.severity}`);
        console.log(`     Line: ${issue.range?.startLine || 'unknown'}`);
        console.log('');
      });
    } else {
      console.log('⚠️ No issues detected - this might indicate:');
      console.log('   1. ESLint rules are not configured properly');
      console.log('   2. Validator is not running');
      console.log('   3. Code is actually valid (unlikely with our test)');
    }

    // Also check what validators ran
    if (result.stats?.validatorsRun) {
      console.log('🔧 Validators that ran:', result.stats.validatorsRun);
    }

  } catch (error) {
    console.error('❌ Test failed:', error.response?.data || error.message);
  }
}

testValidation();
