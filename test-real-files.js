const axios = require('axios');
const fs = require('fs');
const path = require('path');

async function testRealFiles() {
  const testFiles = [
    {
      name: 'React Component (buggy-component.js)',
      path: './real-test-files/buggy-component.js',
      language: 'javascript',
      expectedIssues: 10 // Should find multiple real issues
    },
    {
      name: 'API Service (api-service.js)', 
      path: './real-test-files/api-service.js',
      language: 'javascript',
      expectedIssues: 15 // Should find security and logic issues
    },
    {
      name: 'TypeScript Data Processor (data-processor.ts)',
      path: './real-test-files/data-processor.ts', 
      language: 'typescript',
      expectedIssues: 20 // Should find type and logic issues
    }
  ];

  console.log('🔍 TESTING REAL PRODUCTION FILES WITH ACTUAL BUGS');
  console.log('=' .repeat(60));

  for (const testFile of testFiles) {
    console.log(`\\n📁 Testing: ${testFile.name}`);
    console.log('-'.repeat(50));
    
    try {
      // Read the actual file content
      const content = fs.readFileSync(testFile.path, 'utf8');
      console.log(`📊 File size: ${content.length} characters`);
      console.log(`🎯 Expected issues: ~${testFile.expectedIssues}`);
      
      // Send to validator
      const response = await axios.post('http://localhost:3000/api/v1/validate/sync', {
        content: content,
        fileName: path.basename(testFile.path),
        language: testFile.language,
        preferences: { 
          privacyMode: 'third-party-allowed', // Allow AI validators
          maxIssues: 100 
        }
      }, {
        headers: { 
          'X-API-Key': 'test-api-key', 
          'Content-Type': 'application/json' 
        }
      });

      const result = response.data;
      const issueCount = result.issues?.length || 0;
      
      console.log(`\\n✅ RESULTS:`);
      console.log(`   Issues found: ${issueCount}`);
      console.log(`   Execution time: ${result.stats?.latencyMs || 0}ms`);
      console.log(`   Cost estimate: $${result.stats?.costEstimate || 0}`);
      
      if (result.stats?.validatorsRun) {
        console.log(`   Validators used: ${result.stats.validatorsRun.join(', ')}`);
      }

      if (issueCount > 0) {
        console.log(`\\n🐛 TOP ISSUES FOUND:`);
        result.issues.slice(0, 8).forEach((issue, i) => {
          console.log(`   ${i+1}. [${issue.severity.toUpperCase()}] ${issue.message}`);
          console.log(`      Rule: ${issue.ruleId || 'unknown'} | Line: ${issue.range?.startLine || '?'}`);
        });
        
        if (issueCount > 8) {
          console.log(`   ... and ${issueCount - 8} more issues`);
        }
      } else {
        console.log(`   ⚠️ No issues found - this suggests:`);
        console.log(`      1. Validators need configuration updates`);
        console.log(`      2. Rules are too permissive`);
        console.log(`      3. File type not properly detected`);
      }

      // Performance assessment
      const performance = issueCount >= testFile.expectedIssues * 0.3 ? '🎯 GOOD' : 
                         issueCount > 0 ? '⚠️ PARTIAL' : '❌ POOR';
      console.log(`\\n📈 Detection Performance: ${performance}`);
      
    } catch (error) {
      console.error(`❌ Error testing ${testFile.name}:`, error.response?.data || error.message);
    }
  }

  console.log('\\n' + '='.repeat(60));
  console.log('🎯 REAL-WORLD VALIDATION TEST COMPLETE');
  console.log('\\nThis tests the system against actual production bugs that would');
  console.log('exist in real codebases, not artificial test cases.');
}

testRealFiles();
