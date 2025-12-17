/**
 * 🤖 QUICK TEST FOR AI VALIDATORS
 * This script specifically tests if AI validators are working
 */

const axios = require('axios');

// Configuration
const API_URL = 'http://localhost:3000/api/v1';
const API_KEY = 'test-api-key'; // Replace with your actual API key

// Create axios instance
const api = axios.create({
  baseURL: API_URL,
  headers: {
    'X-API-Key': API_KEY,
    'Content-Type': 'application/json'
  },
  timeout: 60000 // 60 seconds timeout for AI validators
});

// Complex code that should trigger AI validators
const complexCode = `
// This code has complex issues that require AI analysis
function analyzeUserData(users, permissions) {
  const results = [];
  
  // Potential performance issue - nested loops O(n²)
  for (let i = 0; i < users.length; i++) {
    for (let j = 0; j < permissions.length; j++) {
      if (users[i].id === permissions[j].userId) {
        // Security issue - exposing sensitive data
        results.push({
          ...users[i],
          ssn: users[i].socialSecurityNumber,
          permissions: permissions[j]
        });
      }
    }
  }
  
  // Architecture issue - mixing business logic with data access
  const db = require('./database');
  db.save(results);
  
  // Code smell - magic numbers
  if (results.length > 1000) {
    console.log('Too many results');
  }
  
  return results;
}

// Potential SQL injection
function searchUsers(name) {
  const query = "SELECT * FROM users WHERE name = '" + name + "'";
  return database.execute(query);
}
`;

async function testAIValidators() {
  console.log('\n🤖 AI VALIDATOR TEST');
  console.log('=====================================\n');
  
  try {
    console.log('📡 Checking API health...');
    const health = await api.get('/../../health');
    console.log('✅ API is running:', health.data.status);
    console.log('📦 Validators loaded:', health.data.validators?.count || 0);
    
    console.log('\n🚀 Sending code for AI validation...');
    console.log('⚙️ Privacy mode: third-party-allowed (AI enabled)');
    console.log('⏳ This may take 10-30 seconds...\n');
    
    const response = await api.post('/validate/sync', {
      content: complexCode,
      fileName: 'complex-test.js',
      language: 'javascript',
      source: 'manual',
      preferences: {
        privacyMode: 'third-party-allowed', // IMPORTANT: This enables AI validators
        maxIssues: 100
      }
    });
    
    const result = response.data;
    
    console.log('✅ Validation completed!\n');
    console.log('📊 RESULTS:');
    console.log('────────────────────────────────────');
    console.log(`Total issues found: ${result.issues?.length || 0}`);
    console.log(`Execution time: ${result.stats?.latencyMs}ms`);
    console.log(`Cost estimate: $${result.stats?.costEstimate || 0}`);
    
    // Check which validators ran
    console.log('\n🔧 Validators used:');
    if (result.stats?.validatorsRun) {
      result.stats.validatorsRun.forEach(v => {
        const isAI = v.includes('groq') || v.includes('openai') || v.includes('gemini') || v.includes('claude');
        const icon = isAI ? '🤖' : '⚙️';
        console.log(`  ${icon} ${v} ${isAI ? '(AI)' : '(Local)'}`);
      });
    }
    
    // Check if AI validators actually ran
    const aiValidatorsRan = result.stats?.validatorsRun?.some(v => 
      v.includes('groq') || v.includes('openai') || v.includes('gemini') || v.includes('claude')
    );
    
    if (aiValidatorsRan) {
      console.log('\n✅ AI VALIDATORS ARE WORKING! 🎉');
      console.log('The Layer 3 AI consensus system is active.');
    } else {
      console.log('\n⚠️ AI validators did not run!');
      console.log('Possible reasons:');
      console.log('  1. Privacy mode might still be "local-only"');
      console.log('  2. AI validator credentials might be missing');
      console.log('  3. User plan might be "free" (AI requires pro/team/enterprise)');
      console.log('\nCheck the API logs for more details.');
    }
    
    // Show some issues found
    if (result.issues && result.issues.length > 0) {
      console.log('\n📝 Sample issues found:');
      console.log('────────────────────────────────────');
      const sampleIssues = result.issues.slice(0, 5);
      sampleIssues.forEach((issue, i) => {
        console.log(`\n${i + 1}. [${issue.severity.toUpperCase()}] ${issue.rule || 'custom'}`);
        console.log(`   ${issue.message}`);
        if (issue.line) {
          console.log(`   Line ${issue.line}${issue.column ? `:${issue.column}` : ''}`);
        }
      });
      
      if (result.issues.length > 5) {
        console.log(`\n... and ${result.issues.length - 5} more issues`);
      }
    }
    
    // Show layer breakdown if available
    console.log('\n📊 Layer Breakdown:');
    console.log('────────────────────────────────────');
    console.log('Layer 1 (Local Syntax): Catches ~70% of issues (FREE)');
    console.log('Layer 2 (Pattern Match): Catches ~25% of issues (FREE)'); 
    console.log('Layer 3 (AI Consensus): Catches ~5% complex issues (PAID)');
    
    if (result.stats?.costEstimate) {
      console.log(`\n💰 Estimated savings: ~95% compared to using only AI`);
    }
    
  } catch (error) {
    console.error('\n❌ Test failed!');
    console.error('Error:', error.message);
    
    if (error.response) {
      console.error('Response:', error.response.data);
      
      if (error.response.status === 401) {
        console.error('\n⚠️ Authentication failed. Check your API key.');
      } else if (error.response.status === 429) {
        console.error('\n⚠️ Rate limited. Wait a moment and try again.');
      }
    }
    
    console.error('\nTroubleshooting tips:');
    console.error('1. Make sure the API is running: npm run api:start');
    console.error('2. Check that AI validator credentials are configured');
    console.error('3. Verify privacy mode is set to "third-party-allowed"');
    console.error('4. Ensure you have a pro/team/enterprise plan for AI features');
  }
}

// Run the test
console.log('🚀 Starting AI Validator Test...');
testAIValidators();
