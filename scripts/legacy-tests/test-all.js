/**
 * Master Test Runner - Runs all implementation tests
 * Confirms all planned features are working
 */

const { execSync } = require('child_process');
const path = require('path');

console.log('╔════════════════════════════════════════════════════════════╗');
console.log('║        AI Validator Implementation Test Suite               ║');
console.log('╚════════════════════════════════════════════════════════════╝\n');

const tests = [
    { name: 'Next.js Build Config', file: 'test-nextjs-build.js' },
    { name: 'Register Route Redirect', file: 'test-register-route.js' },
    { name: 'Login Success Page', file: 'test-login-success.js' },
    { name: 'Sidebar Auth UI', file: 'test-sidebar-auth-ui.js' },
    { name: 'Dashboard API Key Sync', file: 'test-dashboard-sync.js' },
    { name: 'IDE Redirect Protocol', file: 'test-ide-redirect.js' }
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
console.log(`║  Total Tests: ${tests.length.toString().padEnd(42)} ║`);
console.log(`║  ✅ Passed:   ${passed.toString().padEnd(42)} ║`);
console.log(`║  ❌ Failed:   ${failed.toString().padEnd(42)} ║`);
console.log('╚════════════════════════════════════════════════════════════╝\n');

if (failed > 0) {
    console.error('❌ SOME TESTS FAILED');
    process.exit(1);
} else {
    console.log('🎉 ALL TESTS PASSED - Implementation verified!');
    process.exit(0);
}
