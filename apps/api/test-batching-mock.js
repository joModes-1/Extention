/**
 * Mock test for AI batching - tests batching logic without real API calls
 * Run: node test-batching-mock.js
 */

const AIBatchProcessor = require('../../packages/validators/utils/AIBatchProcessor');

// Demo: 9 slices, 3 batches - SHOW ALL RESULTS
async function demo9Slices3Batches() {
  console.log('\n' + '='.repeat(70));
  console.log('🎯 DEMO: 9 SLICES → 3 BATCHES (Full Results)');
  console.log('='.repeat(70));

  const processor = new AIBatchProcessor({
    enabled: true,
    slicesPerBatch: 3,
    maxConcurrent: 3,
    apiTimeoutMs: 30000
  });

  // Create exactly 9 slices
  const slices = [
    { id: 'slice-0', type: 'function', name: 'validateUser', lineStart: 10, lineEnd: 45 },
    { id: 'slice-1', type: 'class', name: 'AuthService', lineStart: 50, lineEnd: 120 },
    { id: 'slice-2', type: 'async', name: 'fetchData', lineStart: 125, lineEnd: 160 },
    { id: 'slice-3', type: 'function', name: 'processPayment', lineStart: 165, lineEnd: 200 },
    { id: 'slice-4', type: 'class', name: 'PaymentGateway', lineStart: 205, lineEnd: 280 },
    { id: 'slice-5', type: 'function', name: 'calculateTax', lineStart: 285, lineEnd: 310 },
    { id: 'slice-6', type: 'async', name: 'sendEmail', lineStart: 315, lineEnd: 350 },
    { id: 'slice-7', type: 'function', name: 'logActivity', lineStart: 355, lineEnd: 380 },
    { id: 'slice-8', type: 'class', name: 'Logger', lineStart: 385, lineEnd: 420 }
  ];

  console.log(`\n📋 Input: ${slices.length} slices`);
  slices.forEach((s, i) => {
    console.log(`   ${i + 1}. ${s.type.toUpperCase()}: ${s.name} (lines ${s.lineStart}-${s.lineEnd})`);
  });

  console.log(`\n⚙️  Config: ${processor.config.slicesPerBatch} slices per batch, max ${processor.config.maxConcurrent} concurrent`);
  console.log(`📊 Expected: ${Math.ceil(slices.length / processor.config.slicesPerBatch)} batches`);

  // Process with detailed logging
  const processBatchFn = async (batchSlices, batchIndex) => {
    console.log(`\n🔄 BATCH ${batchIndex + 1} STARTED`);
    console.log(`   Contains ${batchSlices.length} slices:`);
    batchSlices.forEach((s, i) => {
      console.log(`     ${i + 1}. ${s.name} (${s.type})`);
    });

    // Simulate API delay
    await new Promise(r => setTimeout(r, 100));

    // Generate mock AI response for this batch
    const batchIssues = batchSlices.map((s, i) => ({
      title: `Issue found in ${s.name}`,
      severity: i === 0 ? 'critical' : 'major',
      startLine: s.lineStart + 2,
      endLine: s.lineEnd - 2,
      message: `AI detected potential ${i === 0 ? 'security vulnerability' : 'performance issue'} in ${s.name}`,
      batchIndex: batchIndex,
      sliceId: s.id,
      confidence: 85 + (i * 5)
    }));

    const tokensUsed = batchSlices.length * 150 + (batchIndex * 50);

    console.log(`   ✅ BATCH ${batchIndex + 1} COMPLETE`);
    console.log(`      Issues found: ${batchIssues.length}`);
    batchIssues.forEach((issue, i) => {
      console.log(`        ${i + 1}. [${issue.severity.toUpperCase()}] Line ${issue.startLine}: ${issue.message}`);
    });

    return {
      issues: batchIssues,
      tokensUsed: tokensUsed,
      enhancedCode: null
    };
  };

  const startTime = Date.now();
  const result = await processor.processAllSlices({
    slices,
    validatorName: 'AI Validator',
    processBatchFn
  });
  const duration = Date.now() - startTime;

  // Show final results
  console.log('\n' + '='.repeat(70));
  console.log('📊 FINAL RESULTS');
  console.log('='.repeat(70));
  console.log(`\n✅ Processing Complete!`);
  console.log(`   Duration: ${duration}ms`);
  console.log(`   Total API calls: ${result.batchCount}`);
  console.log(`   Total tokens used: ${result.tokensUsed}`);
  console.log(`   Total issues found: ${result.issues.length}`);

  console.log(`\n📋 ALL ISSUES REPORTED (${result.issues.length} total):`);
  result.issues.forEach((issue, i) => {
    console.log(`\n   ${i + 1}. [${issue.severity?.toUpperCase()}] ${issue.title}`);
    console.log(`      📍 Location: Line ${issue.startLine}-${issue.endLine}`);
    console.log(`      📝 Message: ${issue.message}`);
    console.log(`      🎯 Confidence: ${issue.confidence}%`);
    console.log(`      📦 From Batch: ${issue.batchIndex + 1}`);
    console.log(`      🔗 Slice ID: ${issue.sliceId}`);
  });

  // Batch breakdown
  console.log(`\n📦 BATCH BREAKDOWN:`);
  const batchGroups = {};
  result.issues.forEach(issue => {
    const batchNum = issue.batchIndex + 1;
    if (!batchGroups[batchNum]) batchGroups[batchNum] = [];
    batchGroups[batchNum].push(issue);
  });

  Object.entries(batchGroups).forEach(([batchNum, issues]) => {
    console.log(`   Batch ${batchNum}: ${issues.length} issues`);
  });

  console.log('\n' + '='.repeat(70));
  console.log('🎉 DEMO COMPLETE: 9 slices → 3 batches → All results shown');
  console.log('='.repeat(70));

  return true;
}

// Mock the OpenAI client
class MockOpenAIClient {
  constructor(options = {}) {
    this.delay = options.delay || 100;
    this.shouldFail = options.shouldFail || false;
    this.callCount = 0;
  }

  async chat() {
    return {
      completions: {
        create: async ({ model, messages }) => {
          this.callCount++;
          const batchNum = this.callCount;
          console.log(`  [Mock API] Batch ${batchNum} called with model: ${model}`);

          // Simulate API delay
          await new Promise(r => setTimeout(r, this.delay));

          if (this.shouldFail) {
            throw new Error('Mock API failure');
          }

          // Return mock response with issues based on batch number
          return {
            usage: { total_tokens: 150 + (batchNum * 50) },
            choices: [{
              message: {
                content: JSON.stringify({
                  issues: [
                    {
                      title: `Mock Issue ${batchNum}`,
                      severity: batchNum % 2 === 0 ? 'major' : 'critical',
                      startLine: batchNum * 10,
                      endLine: batchNum * 10 + 5,
                      explanation: `This is a mock issue from batch ${batchNum}`,
                      confidencePercent: 85
                    }
                  ]
                })
              }
            }]
          };
        }
      }
    };
  }
}

// Test 1: AIBatchProcessor basic functionality
async function testBatchProcessor() {
  console.log('\n📦 Test 1: AIBatchProcessor Basic Functionality');
  console.log('=' .repeat(50));

  const processor = new AIBatchProcessor({
    enabled: true,
    slicesPerBatch: 3,
    maxConcurrent: 2,
    apiTimeoutMs: 5000
  });

  // Create 10 mock slices
  const slices = Array.from({ length: 10 }, (_, i) => ({
    id: `slice-${i}`,
    data: `data-${i}`
  }));

  console.log(`Created ${slices.length} mock slices`);
  console.log(`Config: ${processor.config.slicesPerBatch} per batch, max ${processor.config.maxConcurrent} concurrent`);

  // Mock process function
  let apiCallCount = 0;
  const processBatchFn = async (batchSlices, batchIndex) => {
    apiCallCount++;
    console.log(`  Processing batch ${batchIndex + 1}: ${batchSlices.length} slices`);
    
    // Simulate API delay
    await new Promise(r => setTimeout(r, 50));
    
    return {
      issues: batchSlices.map((s, i) => ({
        title: `Issue from ${s.id}`,
        severity: 'minor',
        batchIndex: batchIndex
      })),
      tokensUsed: batchSlices.length * 50,
      enhancedCode: null
    };
  };

  const startTime = Date.now();
  const result = await processor.processAllSlices({
    slices,
    validatorName: 'Mock Validator',
    processBatchFn
  });
  const duration = Date.now() - startTime;

  console.log(`\n✅ Results:`);
  console.log(`  - Total issues: ${result.issues.length}`);
  console.log(`  - API calls made: ${result.batchCount} (expected: ${Math.ceil(slices.length / 3)})`);
  console.log(`  - Total tokens: ${result.tokensUsed}`);
  console.log(`  - Duration: ${duration}ms`);
  console.log(`  - Batches: ${result.batchCount}`);
  console.log(`  - Errors: ${result.errorCount}`);

  // Verify results
  const expectedBatches = Math.ceil(slices.length / 3);
  if (result.batchCount !== expectedBatches) {
    console.error(`❌ FAILED: Expected ${expectedBatches} batches, got ${result.batchCount}`);
    return false;
  }
  if (result.issues.length !== slices.length) {
    console.error(`❌ FAILED: Expected ${slices.length} issues, got ${result.issues.length}`);
    return false;
  }

  console.log('✅ PASSED\n');
  return true;
}

// Test 2: Batching disabled
async function testBatchingDisabled() {
  console.log('\n📦 Test 2: Batching Disabled');
  console.log('=' .repeat(50));

  const processor = new AIBatchProcessor({
    enabled: false, // DISABLED
    slicesPerBatch: 3,
    maxConcurrent: 2
  });

  const slices = Array.from({ length: 10 }, (_, i) => ({ id: `slice-${i}` }));
  
  let callCount = 0;
  const processBatchFn = async (allSlices, batchIndex) => {
    callCount++;
    console.log(`  Called once with ${allSlices.length} slices (batching disabled)`);
    return {
      issues: allSlices.map(s => ({ title: `Issue from ${s.id}` })),
      tokensUsed: allSlices.length * 100
    };
  };

  const result = await processor.processAllSlices({
    slices,
    validatorName: 'Mock Validator',
    processBatchFn
  });

  console.log(`\n✅ Results:`);
  console.log(`  - API calls: ${callCount} (expected: 1)`);
  console.log(`  - Issues: ${result.issues.length}`);

  if (callCount !== 1) {
    console.error(`❌ FAILED: Expected 1 API call when batching disabled, got ${callCount}`);
    return false;
  }

  console.log('✅ PASSED\n');
  return true;
}

// Test 3: Concurrency limiting
async function testConcurrencyLimit() {
  console.log('\n📦 Test 3: Concurrency Limit (max 2 concurrent)');
  console.log('=' .repeat(50));

  const processor = new AIBatchProcessor({
    enabled: true,
    slicesPerBatch: 2,
    maxConcurrent: 2, // Max 2 concurrent
    apiTimeoutMs: 5000
  });

  // Create 8 slices = 4 batches
  const slices = Array.from({ length: 8 }, (_, i) => ({ id: `slice-${i}` }));

  let activeCalls = 0;
  let maxConcurrent = 0;
  const processBatchFn = async (batchSlices, batchIndex) => {
    activeCalls++;
    maxConcurrent = Math.max(maxConcurrent, activeCalls);
    console.log(`  [START] Batch ${batchIndex + 1} (active: ${activeCalls})`);
    
    await new Promise(r => setTimeout(r, 100)); // Delay to allow overlap detection
    
    activeCalls--;
    console.log(`  [END] Batch ${batchIndex + 1} (active: ${activeCalls})`);
    
    return {
      issues: [{ title: `Batch ${batchIndex + 1}` }],
      tokensUsed: 100
    };
  };

  await processor.processAllSlices({
    slices,
    validatorName: 'Mock Validator',
    processBatchFn
  });

  console.log(`\n✅ Results:`);
  console.log(`  - Max concurrent calls: ${maxConcurrent} (expected: <= 2)`);

  if (maxConcurrent > 2) {
    console.error(`❌ FAILED: Max concurrent exceeded limit (${maxConcurrent} > 2)`);
    return false;
  }

  console.log('✅ PASSED\n');
  return true;
}

// Test 4: Timeout handling
async function testTimeoutHandling() {
  console.log('\n📦 Test 4: Timeout Handling');
  console.log('=' .repeat(50));

  const processor = new AIBatchProcessor({
    enabled: true,
    apiTimeoutMs: 100 // 100ms timeout
  });

  // Create a slow promise that will timeout
  const slowPromise = new Promise(resolve => {
    setTimeout(() => resolve('slow'), 200);
  });

  try {
    await processor.withTimeout(slowPromise, 100, 'Slow operation');
    console.error('❌ FAILED: Should have thrown timeout error');
    return false;
  } catch (err) {
    if (err.message.includes('timed out')) {
      console.log('✅ Timeout correctly detected');
      console.log('✅ PASSED\n');
      return true;
    }
    console.error(`❌ FAILED: Wrong error: ${err.message}`);
    return false;
  }
}

// Test 5: Rate limit handling
async function testRateLimitHandling() {
  console.log('\n📦 Test 5: Rate Limit Detection');
  console.log('=' .repeat(50));

  const processor = new AIBatchProcessor({
    maxRetryWaitSeconds: 5
  });

  // Test various rate limit error formats
  const testCases = [
    { status: 429, message: 'Rate limit exceeded' },
    { code: 'rate_limit_exceeded', message: 'Too many requests' },
    { message: 'Error: 429 rate limit hit' },
    { response: { status: 429 }, message: 'Bad request' }
  ];

  let passed = 0;
  for (const testCase of testCases) {
    const isRateLimit = processor.isRateLimit(testCase);
    console.log(`  ${isRateLimit ? '✅' : '❌'} Detected: ${JSON.stringify(testCase)}`);
    if (isRateLimit) passed++;
  }

  // Test wait time capping
  const longWaitError = { headers: { 'retry-after': '300' } }; // 5 minutes
  const cappedWait = processor.getRateLimitWaitTime(longWaitError, 5);
  console.log(`\n  Capped wait time: ${cappedWait}s (from 300s, max 5s)`);

  if (cappedWait !== 5) {
    console.error(`❌ FAILED: Wait time not capped correctly (${cappedWait} != 5)`);
    return false;
  }

  console.log(`✅ PASSED (${passed}/${testCases.length} rate limits detected)\n`);
  return passed === testCases.length;
}

// Test 6: Error recovery
async function testErrorRecovery() {
  console.log('\n📦 Test 6: Error Recovery (some batches fail)');
  console.log('=' .repeat(50));

  const processor = new AIBatchProcessor({
    enabled: true,
    slicesPerBatch: 2,
    maxConcurrent: 2
  });

  const slices = Array.from({ length: 6 }, (_, i) => ({ id: `slice-${i}` }));

  let callCount = 0;
  const processBatchFn = async (batchSlices, batchIndex) => {
    callCount++;
    // Make batch 2 fail
    if (batchIndex === 1) {
      throw new Error('Simulated batch failure');
    }
    return {
      issues: batchSlices.map(s => ({ title: `Issue from ${s.id}` })),
      tokensUsed: 100
    };
  };

  const result = await processor.processAllSlices({
    slices,
    validatorName: 'Mock Validator',
    processBatchFn
  });

  console.log(`\n✅ Results:`);
  console.log(`  - Total issues: ${result.issues.length} (from successful batches)`);
  console.log(`  - Error count: ${result.errorCount} (expected: 1)`);
  console.log(`  - Batch count: ${result.batchCount}`);

  if (result.errorCount !== 1) {
    console.error(`❌ FAILED: Expected 1 error, got ${result.errorCount}`);
    return false;
  }

  console.log('✅ PASSED\n');
  return true;
}

// Test 7: Integration with GroqMixtralValidator pattern
async function testGroqValidatorPattern() {
  console.log('\n📦 Test 7: Groq Validator Pattern (Mock)');
  console.log('=' .repeat(50));

  // Simulate the GroqMixtralValidator pattern
  class MockGroqValidator {
    constructor(config = {}) {
      this.batchProcessor = new AIBatchProcessor({
        enabled: config.useBatching !== false,
        slicesPerBatch: config.slicesPerBatch || 3,
        maxConcurrent: config.maxConcurrent || 3,
        apiTimeoutMs: config.apiTimeoutMs || 30000
      });
      this.model = config.model || 'mixtral-8x7b';
    }

    async validate(input, context) {
      const allSlices = context?.programGraphSlices || [];
      
      return this.batchProcessor.processAllSlices({
        slices: allSlices,
        validatorName: 'Mock Groq Validator',
        processBatchFn: async (batchSlices, batchIndex) => {
          return this.processBatchInternal(batchSlices, batchIndex);
        }
      });
    }

    async processBatchInternal(batchSlices, batchIndex) {
      // Simulate API call with timeout
      await this.batchProcessor.withTimeout(
        new Promise(resolve => setTimeout(() => resolve({
          issues: [{ title: `Batch ${batchIndex + 1} issue`, severity: 'major' }],
          tokensUsed: 200,
          enhancedCode: null
        }), 50)),
        1000,
        `Batch ${batchIndex + 1}`
      );

      return {
        issues: [{ title: `Batch ${batchIndex + 1} issue`, severity: 'major' }],
        tokensUsed: 200,
        enhancedCode: null
      };
    }
  }

  const validator = new MockGroqValidator({
    useBatching: true,
    slicesPerBatch: 3,
    maxConcurrent: 2
  });

  const context = {
    programGraphSlices: Array.from({ length: 9 }, (_, i) => ({ 
      id: `slice-${i}`,
      nodes: [],
      edges: []
    }))
  };

  const result = await validator.validate({}, context);

  console.log(`\n✅ Results:`);
  console.log(`  - Slices: ${context.programGraphSlices.length}`);
  console.log(`  - Expected batches: 3`);
  console.log(`  - Actual batches: ${result.batchCount}`);
  console.log(`  - Issues found: ${result.issues.length}`);

  if (result.batchCount !== 3) {
    console.error(`❌ FAILED: Expected 3 batches`);
    return false;
  }

  console.log('✅ PASSED\n');
  return true;
}

// Run all tests
async function runAllTests() {
  // Run demo first
  await demo9Slices3Batches();

  console.log('\n' + '='.repeat(60));
  console.log('🧪 ADDITIONAL UNIT TESTS');
  console.log('='.repeat(60));
  console.log('Testing batching logic WITHOUT real API calls\n');

  const tests = [
    testBatchProcessor,
    testBatchingDisabled,
    testConcurrencyLimit,
    testTimeoutHandling,
    testRateLimitHandling,
    testErrorRecovery,
    testGroqValidatorPattern
  ];

  const results = [];
  for (const test of tests) {
    try {
      results.push(await test());
    } catch (err) {
      console.error(`❌ Test crashed: ${err.message}`);
      results.push(false);
    }
  }

  // Summary
  const passed = results.filter(r => r).length;
  const total = results.length;

  console.log('='.repeat(60));
  console.log(`📊 TEST SUMMARY: ${passed}/${total} passed`);
  console.log('='.repeat(60));

  if (passed === total) {
    console.log('🎉 All tests passed! Batching system is working correctly.\n');
    process.exit(0);
  } else {
    console.log('⚠️ Some tests failed. Review the output above.\n');
    process.exit(1);
  }
}

// Handle errors
process.on('unhandledRejection', (err) => {
  console.error('Unhandled error:', err);
  process.exit(1);
});

// Run tests
runAllTests();
