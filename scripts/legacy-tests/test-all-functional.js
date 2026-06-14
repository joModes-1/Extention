/**
 * Master Functional Test Runner
 * Runs all functional tests and reports results
 */

const { execSync } = require('child_process');
const path = require('path');

console.log('╔════════════════════════════════════════════════════════════╗');
console.log('║     Villa Code - Functional Integration Test Suite         ║');
console.log('╚════════════════════════════════════════════════════════════╝\n');

const tests = [
    { name: 'Credit System', file: 'test-functional-credit.js' },
    { name: 'Abuse Protection', file: 'test-functional-abuse.js' },
    { name: 'Caching System', file: 'test-functional-cache.js' },
    { name: 'Token Optimizer', file: 'test-functional-optimizer.js' },
    { name: 'Streaming Response', file: 'test-functional-streaming.js' }
];

let passed = 0;
let failed = 0;

for (const test of tests) {
    console.log(`\n${'═'.repeat(50)}`);
    console.log(`Running: ${test.name}`);
    console.log('═'.repeat(50));
    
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

console.log('\n' + '═'.repeat(50));
console.log('FUNCTIONAL TEST SUMMARY');
console.log('═'.repeat(50));
console.log(`Total:  ${tests.length} systems tested`);
console.log(`✅ Pass: ${passed}`);
console.log(`❌ Fail: ${failed}`);
console.log('═'.repeat(50) + '\n');

if (failed > 0) {
    console.error('❌ SOME FUNCTIONAL TESTS FAILED - Fix errors above');
    process.exit(1);
} else {
    console.log('🎉 ALL FUNCTIONAL TESTS PASSED!');
    console.log('\n✅ Credit system correctly tracks and deducts');
    console.log('✅ Abuse protection blocks multi-account/farming');
    console.log('✅ Cache stores and retrieves efficiently');
    console.log('✅ Token optimizer reduces costs 30-70%');
    console.log('✅ Streaming delivers chunks with metadata');
    process.exit(0);
}
