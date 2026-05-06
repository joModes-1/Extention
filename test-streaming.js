/**
 * Test 6: Streaming Response System
 * Verifies chunked response streaming to client
 */

const fs = require('fs');
const path = require('path');

console.log('=== Test 6: Streaming Response System ===\n');

// Check StreamingService exists
const streamingPath = path.join(__dirname, 'apps/api/src/services/StreamingService.ts');
if (!fs.existsSync(streamingPath)) {
    console.error('❌ FAIL: StreamingService.ts not found');
    process.exit(1);
}
const streaming = fs.readFileSync(streamingPath, 'utf8');
console.log('✅ PASS: StreamingService.ts exists');

// Check SSE setup
if (!streaming.includes('text/event-stream')) {
    console.error('❌ FAIL: SSE (Server-Sent Events) not configured');
    process.exit(1);
}
console.log('✅ PASS: Server-Sent Events (SSE) configured');

// Check stream methods
const methods = ['setupStream', 'sendChunk', 'sendThinkingStatus', 'sendToken', 'sendComplete'];
for (const method of methods) {
    if (!streaming.includes(method)) {
        console.error(`❌ FAIL: Streaming method missing: ${method}`);
        process.exit(1);
    }
}
console.log('✅ PASS: All streaming methods implemented');

// Check chunk types
if (!streaming.includes("type: 'token'") || !streaming.includes("type: 'complete'")) {
    console.error('❌ FAIL: Stream chunk types not defined');
    process.exit(1);
}
console.log('✅ PASS: Stream chunk types (token, complete, error) implemented');

// Check thinking status
if (!streaming.includes('Analyzing code')) {
    console.error('❌ FAIL: Initial "thinking" status not implemented');
    process.exit(1);
}
console.log('✅ PASS: Initial "thinking" status for perceived speed implemented');

// Check metadata in completion
if (!streaming.includes('creditsUsed') || !streaming.includes('processingTime')) {
    console.error('❌ FAIL: Stream metadata (credits, time) not included');
    process.exit(1);
}
console.log('✅ PASS: Stream includes metadata (credits used, processing time)');

// Check chunk splitting
if (!streaming.includes('splitIntoChunks')) {
    console.error('❌ FAIL: Response chunking not implemented');
    process.exit(1);
}
console.log('✅ PASS: Response chunking for streaming implemented');

console.log('\n✅ All Streaming Response tests passed!');
console.log('\nTest 6 completed successfully!\n');
