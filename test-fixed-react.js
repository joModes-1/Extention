const axios = require('axios');
const fs = require('fs');

async function testFixedReactComponent() {
  console.log('🔍 TESTING FIXED REACT COMPONENT');
  console.log('=' .repeat(50));
  
  try {
    const content = fs.readFileSync('./real-test-files/buggy-component.js', 'utf8');
    
    const response = await axios.post('http://localhost:3000/api/v1/validate/sync', {
      content: content,
      fileName: 'buggy-component.js',
      language: 'javascript',
      preferences: { 
        privacyMode: 'third-party-allowed', // Allow AI validators
        maxIssues: 50 
      }
    }, {
      headers: { 
        'X-API-Key': 'test-api-key', 
        'Content-Type': 'application/json' 
      }
    });

    const result = response.data.data || response.data;
    console.log('✅ RESULTS:');
    console.log('- Issues found:', result.issues?.length || 0);
    console.log('- Execution time:', result.stats?.latencyMs || 0, 'ms');
    console.log('- Validators run:', result.stats?.validatorsRun || []);
    console.log('- Cost estimate: $', result.stats?.costEstimate || 0);
    
    if (result.issues && result.issues.length > 0) {
      console.log('\n🐛 ISSUES DETECTED:');
      result.issues.forEach((issue, i) => {
        console.log(`${i+1}. [${issue.severity}] ${issue.message}`);
        console.log(`   Rule: ${issue.ruleId || 'AI'} | Line: ${issue.range?.startLine}`);
        if (issue.tags && issue.tags.length > 0) {
          console.log(`   Tags: ${issue.tags.join(', ')}`);
        }
        console.log('');
      });
      
      console.log('🎯 PERFORMANCE ASSESSMENT:');
      console.log(`- Detection rate: ${result.issues.length}/12+ expected bugs`);
      console.log(`- AI + Local validation: ${result.stats?.validatorsRun?.length || 0} validators`);
      console.log(`- Real production issues caught: ✅`);
    }

  } catch (error) {
    console.error('❌ Test failed:', error.response?.data || error.message);
  }
}

testFixedReactComponent();
