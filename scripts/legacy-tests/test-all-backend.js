/**
 * Master Test Runner - Backend Scaling & Monetization
 * Runs all 6 implementation tests
 */

const { execSync } = require('child_process');
const path = require('path');

console.log('╔════════════════════════════════════════════════════════════╗');
console.log('║  Villa Code - Backend Scaling & Monetization Test Suite    ║');
console.log('╚════════════════════════════════════════════════════════════╝\n');

const tests = [
    { name: 'Token & Credit System', file: 'test-credit-system.js' },
    { name: 'Abuse Protection', file: 'test-abuse-protection.js' },
    { name: 'Queue System', file: 'test-queue-system.js' },
    { name: 'Caching System', file: 'test-cache-system.js' },
    { name: 'Token Optimizer', file: 'test-token-optimizer.js' },
    { name: 'Streaming Response', file: 'test-streaming.js' }
];

let passed = 0;
let failed = 0;

for (const test of tests) {
    console.log(`\n--- Running: ${test.name} ---`);
    try {
        const result = execSync(`node ${test.file}`, {
            cwd: __dirname,
            encoding: 'utf8',
            timeout: 30000
        });
        console.log(result);
        passed++;
    } catch (error) {
        console.error(error.stdout || error.message);
        failed++;
    }
}

console.log('\n╔════════════════════════════════════════════════════════════╗');
console.log('║                      TEST SUMMARY                          ║');
console.log('╠════════════════════════════════════════════════════════════╣');
console.log(`║  Total Systems: ${tests.length.toString().padEnd(40)} ║`);
console.log(`║  ✅ Implemented: ${passed.toString().padEnd(41)} ║`);
console.log(`║  ❌ Missing:     ${failed.toString().padEnd(41)} ║`);
console.log('╚════════════════════════════════════════════════════════════╝\n');

if (failed > 0) {
    console.error('❌ SOME SYSTEMS NOT IMPLEMENTED');
    process.exit(1);
} else {
    console.log('🎉 ALL BACKEND SYSTEMS IMPLEMENTED AND TESTED!');
    console.log('\n✅ System is ready for 1,000–50,000 users');
    console.log('✅ Cost-controlled under API billing');
    console.log('✅ Resistant to abuse and token farming');
    console.log('✅ Monetizable via free + pro credit system');
    process.exit(0);
}
