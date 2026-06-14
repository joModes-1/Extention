/**
 * Test 3: Login Success Page
 * Verifies that /login/success page handles IDE redirects with tokens
 */

const fs = require('fs');
const path = require('path');

console.log('=== Test 3: Login Success Page ===\n');

const successPagePath = path.join(__dirname, 'apps/dashboard/src/app/login/success/page.tsx');
console.log('Reading:', successPagePath);

if (!fs.existsSync(successPagePath)) {
    console.error('❌ FAIL: /login/success/page.tsx not found');
    process.exit(1);
}

const content = fs.readFileSync(successPagePath, 'utf8');
console.log('Login success page content (first 50 lines):');
const lines = content.split('\n');
lines.slice(0, 50).forEach(line => console.log(line));
console.log('...');
console.log();

// Check that it extracts tokens from URL
const checks = [
    { name: 'accessToken extraction', pattern: /accessToken/ },
    { name: 'refreshToken extraction', pattern: /refreshToken/ },
    { name: 'email extraction', pattern: /email/ },
    { name: 'userId extraction', pattern: /userId/ },
    { name: 'window.location.href redirect', pattern: /window\.location\.href/ },
    { name: 'countdown timer', pattern: /countdown|setInterval/ },
    { name: 'window.close() for auto-close', pattern: /window\.close/ }
];

let passed = 0;
for (const check of checks) {
    if (check.pattern.test(content)) {
        console.log(`✅ PASS: ${check.name}`);
        passed++;
    } else {
        console.error(`❌ FAIL: ${check.name} not found`);
    }
}

if (passed < checks.length) {
    console.error(`\n❌ FAIL: Only ${passed}/${checks.length} checks passed`);
    process.exit(1);
}

console.log(`\n✅ All ${passed} checks passed!`);
console.log('\nTest 3 completed successfully!\n');
