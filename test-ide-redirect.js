/**
 * Test 6: IDE Redirect Protocol
 * Verifies that browser redirects back to IDE with proper protocol handling
 */

const fs = require('fs');
const path = require('path');

console.log('=== Test 6: IDE Redirect Protocol ===\n');

const successPagePath = path.join(__dirname, 'apps/dashboard/src/app/login/success/page.tsx');
const extPath = path.join(__dirname, 'extensions/vscode/src/extension.ts');

console.log('Reading:', successPagePath);
const successContent = fs.readFileSync(successPagePath, 'utf8');

console.log('Reading:', extPath);
const extContent = fs.readFileSync(extPath, 'utf8');

// Check for redirect methods
const checks = [
    { name: 'window.location.href redirect', pattern: /window\.location\.href.*ideUrl/, file: 'success' },
    { name: 'Hidden iframe backup method', pattern: /iframe.*src.*ideUrl/, file: 'success' },
    { name: 'Protocol scheme detection', pattern: /vscode\.env\.uriScheme/, file: 'ext' },
    { name: 'Redirect URI construction', pattern: /redirectUri|redirect.*encodeURIComponent/, file: 'ext' },
    { name: 'Token parameters in URL', pattern: /accessToken.*refreshToken.*email.*userId/, file: 'ext' },
    { name: 'Handle URI for login callback', pattern: /handleUri.*\/login/, file: 'ext' },
    { name: 'Countdown timer for auto-close', pattern: /countdown|setInterval.*1000/, file: 'success' }
];

let passed = 0;
for (const check of checks) {
    const content = check.file === 'success' ? successContent : extContent;
    if (check.pattern.test(content)) {
        console.log(`✅ PASS: ${check.name}`);
        passed++;
    } else {
        console.error(`❌ FAIL: ${check.name} not found in ${check.file}`);
    }
}

if (passed < checks.length) {
    console.error(`\n❌ FAIL: Only ${passed}/${checks.length} checks passed`);
    process.exit(1);
}

console.log(`\n✅ All ${passed} checks passed!`);
console.log('\nTest 6 completed successfully!\n');
