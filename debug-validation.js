const axios = require('axios');

async function debugValidation() {
  console.log('🔍 DEBUGGING VALIDATION PIPELINE');
  console.log('=' .repeat(50));
  
  try {
    // Test with simple code that should definitely trigger ESLint
    const simpleCode = `
let x = 5;
console.log(y); // undefined variable - should trigger no-undef
if (x = 10) {   // assignment in condition - should trigger no-cond-assign
  console.log("test");
}
console.log("unreachable"); // after return - should trigger no-unreachable
return;
`;

    console.log('📝 Testing with simple code that should trigger ESLint rules...');
    console.log('Code:', simpleCode);
    
    const response = await axios.post('http://localhost:3000/api/v1/validate/sync', {
      content: simpleCode,
      fileName: 'debug.js',
      language: 'javascript',
      validatorType: 'code', // Explicitly request code validators
      preferences: { 
        privacyMode: 'local-only', // Force local validators only
        maxIssues: 100 
      }
    }, {
      headers: { 
        'X-API-Key': 'test-api-key', 
        'Content-Type': 'application/json' 
      }
    });

    console.log('\\n📊 RAW RESPONSE:');
    console.log(JSON.stringify(response.data, null, 2));
    
    // Check if validators are even being called
    if (response.data.stats) {
      console.log('\\n🔧 VALIDATION STATS:');
      console.log('- Execution time:', response.data.stats.latencyMs || 0, 'ms');
      console.log('- Validators run:', response.data.stats.validatorsRun || 'none');
      console.log('- Cache hit:', response.data.stats.cacheHit || false);
      console.log('- Cost estimate:', response.data.stats.costEstimate || 0);
    }

  } catch (error) {
    console.error('❌ Debug failed:', error.response?.data || error.message);
    
    if (error.response?.data) {
      console.log('\\n📋 ERROR DETAILS:');
      console.log(JSON.stringify(error.response.data, null, 2));
    }
  }
}

debugValidation();
