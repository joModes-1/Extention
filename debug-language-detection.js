const axios = require('axios');

async function debugLanguageDetection() {
  console.log('🔍 DEBUGGING LANGUAGE DETECTION');
  console.log('=' .repeat(50));
  
  const testCases = [
    { fileName: 'test.js', expectedLang: 'javascript' },
    { fileName: 'component.jsx', expectedLang: 'javascript' },
    { fileName: 'types.ts', expectedLang: 'typescript' },
    { fileName: 'component.tsx', expectedLang: 'typescript' },
  ];

  for (const testCase of testCases) {
    console.log(`\n📝 Testing: ${testCase.fileName} (expected: ${testCase.expectedLang})`);
    
    try {
      const response = await axios.post('http://localhost:3000/api/v1/validate/sync', {
        content: 'let x = 5; console.log(y);',
        fileName: testCase.fileName,
        language: testCase.expectedLang,
        preferences: { 
          privacyMode: 'local-only',
          maxIssues: 10 
        }
      }, {
        headers: { 
          'X-API-Key': 'test-api-key', 
          'Content-Type': 'application/json' 
        }
      });

      const result = response.data.data || response.data;
      console.log('   Validators run:', result.stats?.validatorsRun || 'none');
      console.log('   Issues found:', result.issues?.length || 0);
      console.log('   Execution time:', result.stats?.latencyMs || 0, 'ms');
      
      if (result.stats?.validatorsRun?.length > 0) {
        console.log('   ✅ Language filtering working');
      } else {
        console.log('   ❌ No validators selected');
      }

    } catch (error) {
      console.error(`   ❌ Error:`, error.response?.data || error.message);
    }
  }
}

debugLanguageDetection();
