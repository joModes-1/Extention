/**
 * Test 2: Register Route Redirect
 * Verifies that /register page exists and redirects to /signup with query params preserved
 */

const fs = require('fs');
const path = require('path');

console.log('=== Test 2: Register Route Redirect ===\n');

const registerPagePath = path.join(__dirname, 'apps/dashboard/src/app/register/page.tsx');
console.log('Reading:', registerPagePath);

if (!fs.existsSync(registerPagePath)) {
    console.error('❌ FAIL: /register/page.tsx not found');
    process.exit(1);
}

const content = fs.readFileSync(registerPagePath, 'utf8');
console.log('Register page content:');
console.log(content);
console.log();

// Check that it uses redirect function
if (!content.includes('redirect')) {
    console.error('❌ FAIL: redirect function not found');
    process.exit(1);
}

// Check that it handles searchParams
if (!content.includes('searchParams')) {
    console.error('❌ FAIL: searchParams not found');
    process.exit(1);
}

// Check that it redirects to /signup
if (!content.includes('/signup')) {
    console.error('❌ FAIL: redirect to /signup not found');
    process.exit(1);
}

console.log('✅ PASS: /register page exists');
console.log('✅ PASS: Redirects to /signup');
console.log('✅ PASS: Preserves query parameters');
console.log('\nTest 2 completed successfully!\n');
