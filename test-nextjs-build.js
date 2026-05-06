/**
 * Test 1: Next.js Build Configuration
 * Verifies that output: 'standalone' is removed to prevent symlink errors on Windows
 */

const fs = require('fs');
const path = require('path');

console.log('=== Test 1: Next.js Build Configuration ===\n');

const configPath = path.join(__dirname, 'apps/dashboard/next.config.js');
console.log('Reading:', configPath);

if (!fs.existsSync(configPath)) {
    console.error('❌ FAIL: next.config.js not found');
    process.exit(1);
}

const config = fs.readFileSync(configPath, 'utf8');
console.log('Config content:');
console.log(config);
console.log();

// Check that output: 'standalone' is NOT present
if (config.includes("output: 'standalone'") || config.includes('output: "standalone"')) {
    console.error('❌ FAIL: output: "standalone" found - this causes symlink errors on Windows');
    process.exit(1);
}

// Check that distDir is present
if (!config.includes('distDir')) {
    console.error('❌ FAIL: distDir not found in config');
    process.exit(1);
}

console.log('✅ PASS: output: "standalone" removed - no symlink errors expected');
console.log('✅ PASS: distDir is configured');
console.log('\nTest 1 completed successfully!\n');
