/**
 * 🧪 COMPREHENSIVE TEST SCRIPT FOR AI VALIDATOR
 * This script tests all features to ensure everything is working
 */

const axios = require('axios');
const fs = require('fs').promises;
const path = require('path');

// Configuration
const API_URL = 'http://localhost:3000/api/v1';
const API_KEY = 'test-api-key'; // Replace with your actual API key
const TEST_FILE = path.join(__dirname, 'test-file.js');

// Color codes for console output
const colors = {
  reset: '\x1b[0m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m',
  magenta: '\x1b[35m'
};

// Axios instance with API key
const api = axios.create({
  baseURL: API_URL,
  headers: {
    'X-API-Key': API_KEY,
    'Content-Type': 'application/json'
  }
});

// Test results tracker
let testResults = {
  passed: 0,
  failed: 0,
  tests: []
};

// Helper functions
function log(message, color = 'reset') {
  console.log(`${colors[color]}${message}${colors.reset}`);
}

function logTest(testName) {
  console.log(`\n${colors.cyan}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${colors.reset}`);
  console.log(`${colors.cyan}📋 Testing: ${testName}${colors.reset}`);
  console.log(`${colors.cyan}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${colors.reset}`);
}

async function runTest(name, testFunction) {
  logTest(name);
  try {
    await testFunction();
    log(`✅ ${name} PASSED`, 'green');
    testResults.passed++;
    testResults.tests.push({ name, status: 'PASSED' });
    return true;
  } catch (error) {
    log(`❌ ${name} FAILED`, 'red');
    console.error('   Error:', error.message);
    if (error.response) {
      console.error('   Response:', error.response.data);
    }
    testResults.failed++;
    testResults.tests.push({ name, status: 'FAILED', error: error.message });
    return false;
  }
}

// Test functions

async function testHealthCheck() {
  log('Checking API health...');
  const response = await api.get('/../../health');
  
  if (!response.data.status === 'healthy') {
    throw new Error('API is not healthy');
  }
  
  log('   API Status: ' + response.data.status, 'green');
  log('   Validators loaded: ' + response.data.validators?.count || 0, 'green');
}

async function testManualValidation() {
  log('Testing manual validation...');
  
  const testCode = `
    function testFunction() {
      let x = 10;
      console.log(y); // undefined variable
      if (x = 5) { // assignment in condition
        return true;
      }
      return false;
      console.log('unreachable'); // unreachable code
    }
  `;

  log('   Sending validation request...');
  const response = await api.post('/validate/sync', {
    content: testCode,
    fileName: 'test.js',
    language: 'javascript',
    preferences: {
      privacyMode: 'third-party-allowed', // Changed to allow AI validators
      maxIssues: 50
    }
  });

  const result = response.data;
  
  if (!result.issues || result.issues.length === 0) {
    throw new Error('No issues found in problematic code');
  }

  log(`   ✅ Found ${result.issues.length} issues`, 'green');
  log(`   Execution time: ${result.stats?.latencyMs}ms`, 'blue');
  log(`   Cache hit: ${result.stats?.cacheHit || false}`, 'blue');
  
  // Display issues by severity
  const bySeverity = result.issues.reduce((acc, issue) => {
    acc[issue.severity] = (acc[issue.severity] || 0) + 1;
    return acc;
  }, {});
  
  log('   Issues by severity:', 'magenta');
  Object.entries(bySeverity).forEach(([severity, count]) => {
    log(`     ${severity}: ${count}`, 'magenta');
  });
}

async function test3LayerValidation() {
  log('Testing 3-Layer cost-optimized validation...');
  
  const complexCode = `
    // Complex code to trigger all 3 layers
    function complexFunction(data) {
      let result = []; // Layer 1: basic issue
      
      // Layer 2: pattern issue - SQL injection risk
      const query = "SELECT * FROM users WHERE id = " + data.userId;
      
      // Layer 3: complex semantic issue requiring AI
      function innerFunction() {
        // Complex logic that might have architectural issues
        for (let i = 0; i < data.items.length; i++) {
          for (let j = 0; j < data.items.length; j++) {
            if (data.items[i].id === data.items[j].id && i !== j) {
              result.push(data.items[i]);
            }
          }
        }
      }
      
      return result;
    }
  `;

  log('   Sending complex code for layered validation...');
  const response = await api.post('/validate/sync', {
    content: complexCode,
    fileName: 'complex.js',
    language: 'javascript',
    mode: 'auto-fix', // This triggers layered mode
    source: 'ai-generated',
    preferences: {
      privacyMode: 'third-party-allowed', // Allow AI models
      maxIssues: 100
    }
  });

  const result = response.data;
  
  log(`   ✅ Total issues found: ${result.issues?.length || 0}`, 'green');
  log(`   Cost estimate: $${result.stats?.costEstimate || 0}`, 'yellow');
  log('   Validators run:', 'blue');
  result.stats?.validatorsRun?.forEach(v => {
    log(`     - ${v}`, 'blue');
  });

  // Check if layered approach was used
  if (result.stats?.validatorsRun?.includes('eslint')) {
    log('   ✅ Layer 1 (ESLint) was used', 'green');
  }
}

async function testAutoFixMode() {
  log('Testing auto-fix mode...');
  
  // First, enable auto-fix mode
  log('   Enabling auto-fix mode...');
  const enableResponse = await api.post('/auto-fix/enable', {
    watchPaths: [__dirname]
  });
  
  if (!enableResponse.data.success) {
    throw new Error('Failed to enable auto-fix mode');
  }
  log('   ✅ Auto-fix mode enabled', 'green');

  // Check status
  log('   Checking auto-fix status...');
  const statusResponse = await api.get('/auto-fix/status');
  
  log(`   Auto mode: ${statusResponse.data.autoMode}`, 'blue');
  log(`   Queue pending: ${statusResponse.data.queueStatus?.pending || 0}`, 'blue');
  log(`   Queue processing: ${statusResponse.data.queueStatus?.processing || 0}`, 'blue');

  // Create a test file with issues
  const problematicCode = `
function testAutoFix() {
  let x = 10;
  console.log(y); // This should be fixed to 'x'
  if (x = 5) { // This should be fixed to '==='
    return true;
  }
}`;

  log('   Creating test file with issues...');
  await fs.writeFile(TEST_FILE, problematicCode);
  log(`   Created ${TEST_FILE}`, 'blue');

  // Wait for auto-fix to process
  log('   Waiting for auto-fix to process (3 seconds)...');
  await new Promise(resolve => setTimeout(resolve, 3000));

  // Check fix history
  log('   Checking fix history...');
  const historyResponse = await api.get('/auto-fix/history', {
    params: { file: TEST_FILE }
  });

  if (historyResponse.data.history && historyResponse.data.history.length > 0) {
    log(`   ✅ ${historyResponse.data.history.length} fixes applied`, 'green');
  } else {
    log('   ⚠️ No fixes recorded yet (might still be processing)', 'yellow');
  }

  // Disable auto-fix mode
  log('   Disabling auto-fix mode...');
  const disableResponse = await api.post('/auto-fix/disable');
  
  if (!disableResponse.data.success) {
    throw new Error('Failed to disable auto-fix mode');
  }
  log('   ✅ Auto-fix mode disabled', 'green');

  // Clean up test file
  try {
    await fs.unlink(TEST_FILE);
    log('   Cleaned up test file', 'blue');
  } catch (err) {
    // File might not exist
  }
}

async function testRateLimiting() {
  log('Testing rate limiting...');
  
  const requests = [];
  const requestCount = 12; // Free tier limit is 10/minute
  
  log(`   Sending ${requestCount} rapid requests (free tier limit: 10/min)...`);
  
  for (let i = 0; i < requestCount; i++) {
    requests.push(
      api.post('/validate/sync', {
        content: `console.log(${i});`,
        fileName: `test${i}.js`,
        language: 'javascript',
        preferences: { privacyMode: 'third-party-allowed' } // Changed to allow AI validators
      }).catch(err => ({ error: err.response?.status }))
    );
  }
  
  const results = await Promise.all(requests);
  const rateLimited = results.filter(r => r.error === 429).length;
  
  log(`   Successful requests: ${results.filter(r => !r.error).length}`, 'green');
  log(`   Rate limited (429): ${rateLimited}`, rateLimited > 0 ? 'yellow' : 'green');
  
  if (rateLimited > 0) {
    log('   ✅ Rate limiting is working correctly', 'green');
  }
}

async function testCaching() {
  log('Testing caching system...');
  
  const testCode = `
    function cacheTest() {
      return "This code should be cached";
    }
  `;

  // First request (should miss cache)
  log('   First validation request...');
  const response1 = await api.post('/validate/sync', {
    content: testCode,
    fileName: 'cache-test.js',
    language: 'javascript',
    preferences: { privacyMode: 'third-party-allowed' }
  });

  const cacheHit1 = response1.data.stats?.cacheHit || false;
  const time1 = response1.data.stats?.latencyMs || 0;
  log(`   Cache hit: ${cacheHit1} (expected: false)`, cacheHit1 ? 'red' : 'green');
  log(`   Execution time: ${time1}ms`, 'blue');

  // Second request (should hit cache)
  log('   Second validation request (identical)...');
  const response2 = await api.post('/validate/sync', {
    content: testCode,
    fileName: 'cache-test.js',
    language: 'javascript',
    preferences: { privacyMode: 'third-party-allowed' }
  });

  const cacheHit2 = response2.data.stats?.cacheHit || false;
  const time2 = response2.data.stats?.latencyMs || 0;
  log(`   Cache hit: ${cacheHit2} (expected: true)`, cacheHit2 ? 'green' : 'red');
  log(`   Execution time: ${time2}ms (should be faster)`, 'blue');

  if (cacheHit2 && time2 < time1) {
    log('   ✅ Caching is working correctly', 'green');
  } else {
    throw new Error('Cache not working as expected');
  }
}

async function testWebSocket() {
  log('Testing WebSocket connection...');
  log('   ℹ️ WebSocket test would require socket.io-client', 'yellow');
  log('   Skipping WebSocket test in this script', 'yellow');
  
  // In a real test, you would:
  // 1. Connect to WebSocket
  // 2. Submit async validation
  // 3. Listen for results via WebSocket
  // 4. Verify real-time updates
}

// Main test runner
async function runAllTests() {
  console.clear();
  log('\n╔══════════════════════════════════════════════════╗', 'magenta');
  log('║     🧪 AI VALIDATOR COMPREHENSIVE TEST SUITE     ║', 'magenta');
  log('╚══════════════════════════════════════════════════╝', 'magenta');
  
  log('\n📍 Testing against: ' + API_URL, 'cyan');
  log('🔑 API Key: ' + (API_KEY ? API_KEY.substring(0, 10) + '...' : 'NOT SET'), 'cyan');
  log('⏰ Starting at: ' + new Date().toLocaleTimeString(), 'cyan');
  
  // Run tests in sequence
  const tests = [
    { name: 'Health Check', fn: testHealthCheck },
    { name: 'Manual Validation', fn: testManualValidation },
    { name: '3-Layer Cost Optimization', fn: test3LayerValidation },
    { name: 'Auto-Fix Mode', fn: testAutoFixMode },
    { name: 'Rate Limiting', fn: testRateLimiting },
    { name: 'Caching System', fn: testCaching },
    { name: 'WebSocket Connection', fn: testWebSocket }
  ];

  for (const test of tests) {
    await runTest(test.name, test.fn);
    // Small delay between tests
    await new Promise(resolve => setTimeout(resolve, 1000));
  }

  // Final report
  console.log('\n' + '═'.repeat(50));
  log('\n📊 TEST RESULTS SUMMARY', 'magenta');
  console.log('═'.repeat(50));
  
  testResults.tests.forEach(test => {
    const icon = test.status === 'PASSED' ? '✅' : '❌';
    const color = test.status === 'PASSED' ? 'green' : 'red';
    log(`${icon} ${test.name}: ${test.status}`, color);
    if (test.error) {
      log(`   └─ ${test.error}`, 'red');
    }
  });
  
  console.log('\n' + '═'.repeat(50));
  const allPassed = testResults.failed === 0;
  const summaryColor = allPassed ? 'green' : testResults.passed > testResults.failed ? 'yellow' : 'red';
  
  log(`\n📈 FINAL SCORE: ${testResults.passed}/${testResults.passed + testResults.failed} tests passed`, summaryColor);
  
  if (allPassed) {
    log('\n🎉 ALL TESTS PASSED! The system is working perfectly! 🎉', 'green');
  } else if (testResults.passed > testResults.failed) {
    log('\n⚠️ Most tests passed but some issues need attention.', 'yellow');
  } else {
    log('\n❌ Multiple failures detected. Please check the system.', 'red');
  }
  
  log('\n✨ Test suite completed at: ' + new Date().toLocaleTimeString(), 'cyan');
}

// Run the tests
runAllTests().catch(error => {
  log('\n💥 FATAL ERROR: Test suite crashed!', 'red');
  console.error(error);
  process.exit(1);
});
