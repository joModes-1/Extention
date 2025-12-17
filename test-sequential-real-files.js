const axios = require('axios');
const fs = require('fs');

async function testSequentialRealFiles() {
  console.log('🧪 Testing Sequential Validation on Real Buggy Files');
  console.log('=' .repeat(60));
  
  const files = [
    { name: 'buggy-component.js', path: './real-test-files/buggy-component.js' },
    { name: 'api-service.js', path: './real-test-files/api-service.js' }
  ];

  for (const file of files) {
    try {
      console.log(`\n📁 Testing: ${file.name}`);
      console.log('-'.repeat(50));
      
      const content = fs.readFileSync(file.path, 'utf8');
      console.log(`📊 File size: ${content.length} characters`);
      console.log(`📝 First 200 chars: ${content.substring(0, 200)}...`);
      
      console.log('\n🔄 Running SEQUENTIAL validation...');
      
      const response = await axios.post('http://localhost:3000/api/v1/validate/sync', {
        content: content,
        fileName: file.name,
        language: file.name.endsWith('.ts') ? 'typescript' : 'javascript',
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
      
      console.log('\n✅ Sequential validation results:');
      console.log('   Issues found:', result.issues?.length || 0);
      console.log('   Execution time:', result.stats?.latencyMs || 0, 'ms');
      console.log('   Validators run:', result.stats?.validatorsRun || []);
      console.log('   Cost estimate: $', result.stats?.costEstimate || 0);
      
      if (result.issues && result.issues.length > 0) {
        console.log('\n🐛 Issues detected by sequential layers:');
        result.issues.forEach((issue, i) => {
          console.log(`   ${i+1}. [${issue.severity}] ${issue.message}`);
          console.log(`      Rule: ${issue.ruleId} | Line: ${issue.range?.startLine} | Source: ${issue.source}`);
          if (issue.suggestedFix) {
            console.log(`      Fix: ${issue.suggestedFix.description}`);
          }
        });
      } else {
        console.log('\n⚠️ No issues found - checking if sequential mode is working...');
      }

      // Check if sequential processing occurred
      if (result.stats?.sequentialVersions) {
        console.log('\n🔄 Sequential processing detected:');
        console.log(`   Code versions: ${result.stats.sequentialVersions.length}`);
        console.log('   Layer 1 → Layer 2 → Layer 3 → Final production code');
      }

      console.log('\n🎯 Expected Sequential Flow:');
      console.log('   1. Layer 1 (ESLint): Fix syntax → Apply fixes → Updated code');
      console.log('   2. Layer 2 (Patterns): Fix patterns → Apply fixes → Updated code');
      console.log('   3. Layer 3 (AI Consensus): Collaborate → Pick best → Production code');

    } catch (error) {
      console.error(`❌ Test failed for ${file.name}:`, error.response?.data || error.message);
    }
  }

  console.log('\n' + '='.repeat(60));
  console.log('🎯 SEQUENTIAL REAL-FILE VALIDATION TEST COMPLETE');
  console.log('This tests the Layer 1→Fix→Layer 2→Fix→Layer 3→Rewrite flow');
  console.log('on actual production code with real bugs! 🚀');
}

testSequentialRealFiles();
