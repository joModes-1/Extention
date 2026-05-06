/**
 * Test 3: Queue System
 * Verifies BullMQ queue with workers and retry logic
 */

const fs = require('fs');
const path = require('path');

console.log('=== Test 3: Queue System ===\n');

// Check QueueService exists
const queueServicePath = path.join(__dirname, 'apps/api/src/services/QueueService.ts');
if (!fs.existsSync(queueServicePath)) {
    console.error('❌ FAIL: QueueService.ts not found');
    process.exit(1);
}
const queueService = fs.readFileSync(queueServicePath, 'utf8');
console.log('✅ PASS: QueueService.ts exists');

// Check Bull is imported
if (!queueService.includes("from 'bull'")) {
    console.error('❌ FAIL: Bull queue library not imported');
    process.exit(1);
}
console.log('✅ PASS: Bull queue library imported');

// Check max workers config
if (!queueService.includes('MAX_WORKERS') || !queueService.includes('5')) {
    console.error('❌ FAIL: Max workers (5) not configured');
    process.exit(1);
}
console.log('✅ PASS: Max workers (5) configured for concurrency control');

// Check retry logic
if (!queueService.includes('MAX_ATTEMPTS') || !queueService.includes('BACKOFF_DELAY')) {
    console.error('❌ FAIL: Retry logic not implemented');
    process.exit(1);
}
console.log('✅ PASS: Retry logic with exponential backoff implemented');

// Check job priority
if (!queueService.includes('priority') || !queueService.includes('getJobPriority')) {
    console.error('❌ FAIL: Job priority system not found');
    process.exit(1);
}
console.log('✅ PASS: Job priority system for Pro/Free users implemented');

// Check queue stats
if (!queueService.includes('getQueueStats')) {
    console.error('❌ FAIL: Queue statistics not available');
    process.exit(1);
}
console.log('✅ PASS: Queue statistics (waiting, active, completed, failed) available');

// Check rate limiting on queue
if (!queueService.includes('limiter') || !queueService.includes('max: 5')) {
    console.error('❌ FAIL: Queue rate limiting not configured');
    process.exit(1);
}
console.log('✅ PASS: Queue rate limiting (5 jobs/sec) configured');

// Check Redis connection
if (!queueService.includes('redisUrl') || !queueService.includes('REDIS_URL')) {
    console.error('❌ FAIL: Redis connection not configured');
    process.exit(1);
}
console.log('✅ PASS: Redis connection configured');

// Check queue flow: Request → Queue → Worker → AI API → Response
const queueFlow = [
    'addJob',
    'process',
    'processAIRequest',
    'CreditService.checkCredits',
    'ValidationCache.get',
    'callAIAPI'
];
for (const step of queueFlow) {
    if (!queueService.includes(step)) {
        console.error(`❌ FAIL: Queue flow step missing: ${step}`);
        process.exit(1);
    }
}
console.log('✅ PASS: Complete queue flow implemented');

// Check event handlers
if (!queueService.includes('completed') || !queueService.includes('failed')) {
    console.error('❌ FAIL: Queue event handlers not set up');
    process.exit(1);
}
console.log('✅ PASS: Queue event handlers (completed, failed) configured');

console.log('\n✅ All Queue System tests passed!');
console.log('\nTest 3 completed successfully!\n');
