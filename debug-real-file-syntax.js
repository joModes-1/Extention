const axios = require('axios');
const fs = require('fs');

async function debugRealFileSyntax() {
  console.log('🔍 DEBUGGING REAL FILE SYNTAX ISSUES');
  console.log('=' .repeat(50));
  
  try {
    // Test the React component file
    const content = fs.readFileSync('./real-test-files/buggy-component.js', 'utf8');
    console.log('📝 Testing React component file...');
    console.log('First 200 chars:', content.substring(0, 200));
    
    const response = await axios.post('http://localhost:3000/api/v1/validate/sync', {
      content: content,
      fileName: 'buggy-component.js',
      language: 'javascript',
      preferences: { 
        privacyMode: 'local-only', // Force local only to see ESLint output
        maxIssues: 50 
      }
    }, {
      headers: { 
        'X-API-Key': 'test-api-key', 
        'Content-Type': 'application/json' 
      }
    });

    const result = response.data.data || response.data;
    console.log('\n📊 DETAILED RESULTS:');
    console.log('- Validators run:', result.stats?.validatorsRun || 'none');
    console.log('- Issues found:', result.issues?.length || 0);
    console.log('- Execution time:', result.stats?.latencyMs || 0, 'ms');
    console.log('- Cache hit:', result.stats?.cacheHit || false);
    
    if (result.issues && result.issues.length > 0) {
      console.log('\n🐛 ALL ISSUES:');
      result.issues.forEach((issue, i) => {
        console.log(`${i+1}. [${issue.severity}] ${issue.message}`);
        console.log(`   Rule: ${issue.ruleId || 'unknown'} | Line: ${issue.range?.startLine}`);
        console.log(`   Source: ${issue.source}`);
      });
    } else {
      console.log('\n⚠️ NO ISSUES - Possible reasons:');
      console.log('1. File has syntax errors preventing rule checks');
      console.log('2. ESLint configuration is too permissive');
      console.log('3. File content is actually valid');
      console.log('4. Import/export statements causing issues');
    }

    // Also show the raw response for debugging
    console.log('\n🔧 RAW RESPONSE SAMPLE:');
    console.log(JSON.stringify(result, null, 2).substring(0, 500) + '...');

  } catch (error) {
    console.error('❌ Debug failed:', error.response?.data || error.message);
  }
}

debugRealFileSyntax();
