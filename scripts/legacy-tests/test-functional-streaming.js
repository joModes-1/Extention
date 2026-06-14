/**
 * Functional Test: Streaming Response
 * Tests SSE chunks and streaming flow
 */

console.log('=== Functional Test: Streaming Response ===\n');

// Mock stream data
const mockStreamData = [];

class MockStreamingService {
  static setupStream(res) {
    mockStreamData.length = 0;
    return { headers: { 'Content-Type': 'text/event-stream' } };
  }

  static sendChunk(res, chunk) {
    mockStreamData.push(chunk);
  }

  static sendThinkingStatus(res) {
    this.sendChunk(res, { type: 'status', data: 'Analyzing code...' });
  }

  static sendToken(res, token) {
    this.sendChunk(res, { type: 'token', data: token });
  }

  static sendComplete(res, result, metadata) {
    this.sendChunk(res, {
      type: 'complete',
      data: JSON.stringify(result),
      metadata
    });
  }

  static async streamAIResponse(response, metadata, chunkDelay = 10) {
    this.setupStream({});
    this.sendThinkingStatus({});

    // Split into chunks
    const chunks = this.splitIntoChunks(response, 10);
    for (const chunk of chunks) {
      this.sendToken({}, chunk);
      await this.delay(chunkDelay);
    }

    this.sendComplete({}, { fullResponse: response }, metadata);
  }

  static splitIntoChunks(text, chunkSize) {
    const chunks = [];
    for (let i = 0; i < text.length; i += chunkSize) {
      chunks.push(text.slice(i, i + chunkSize));
    }
    return chunks;
  }

  static delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

// Run tests
async function runTests() {
  let passed = 0;
  let failed = 0;

  // Test 1: Setup stream
  console.log('Test 1: Setup SSE stream...');
  const res = MockStreamingService.setupStream({});
  if (res.headers['Content-Type'] === 'text/event-stream') {
    console.log('✅ PASS: SSE headers set');
    passed++;
  } else {
    console.log('❌ FAIL: SSE headers not set');
    failed++;
  }

  // Test 2: Send thinking status
  console.log('\nTest 2: Send thinking status...');
  mockStreamData.length = 0;
  MockStreamingService.sendThinkingStatus({});
  if (mockStreamData[0]?.type === 'status' && mockStreamData[0]?.data.includes('Analyzing')) {
    console.log('✅ PASS: Thinking status sent');
    passed++;
  } else {
    console.log('❌ FAIL: Thinking status not correct');
    failed++;
  }

  // Test 3: Send tokens
  console.log('\nTest 3: Send tokens...');
  mockStreamData.length = 0;
  MockStreamingService.sendToken({}, 'Hello');
  MockStreamingService.sendToken({}, ' World');
  if (mockStreamData.length === 2 && mockStreamData[0].data === 'Hello') {
    console.log('✅ PASS: Tokens sent correctly');
    passed++;
  } else {
    console.log('❌ FAIL: Tokens not sent');
    failed++;
  }

  // Test 4: Split into chunks
  console.log('\nTest 4: Split response into chunks...');
  const text = 'This is a longer response that needs chunking';
  const chunks = MockStreamingService.splitIntoChunks(text, 10);
  if (chunks.length >= 4 && chunks.join('') === text) {
    console.log(`✅ PASS: Split into ${chunks.length} chunks`);
    passed++;
  } else {
    console.log('❌ FAIL: Chunking wrong');
    failed++;
  }

  // Test 5: Complete stream
  console.log('\nTest 5: Complete stream...');
  mockStreamData.length = 0;
  await MockStreamingService.streamAIResponse(
    '{"issues":[]}',
    { creditsUsed: 100, processingTime: 500 },
    5
  );
  
  const hasStatus = mockStreamData.some(c => c.type === 'status');
  const hasTokens = mockStreamData.some(c => c.type === 'token');
  const hasComplete = mockStreamData.some(c => c.type === 'complete');
  
  if (hasStatus && hasTokens && hasComplete) {
    console.log(`✅ PASS: Full stream flow (${mockStreamData.length} chunks)`);
    passed++;
  } else {
    console.log('❌ FAIL: Incomplete stream flow');
    failed++;
  }

  // Test 6: Metadata in completion
  console.log('\nTest 6: Metadata in completion...');
  const completeChunk = mockStreamData.find(c => c.type === 'complete');
  if (completeChunk?.metadata?.creditsUsed === 100) {
    console.log('✅ PASS: Metadata includes credits used');
    passed++;
  } else {
    console.log('❌ FAIL: Metadata missing or wrong');
    failed++;
  }

  // Summary
  console.log('\n═══════════════════════════════════════');
  console.log(`Tests: ${passed} passed, ${failed} failed`);
  console.log('═══════════════════════════════════════\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch(err => {
  console.error('Test error:', err);
  process.exit(1);
});
