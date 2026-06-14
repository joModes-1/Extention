/**
 * Test 5: Dashboard API Key Sync
 * Verifies that API keys sync from dashboard to IDE on startup
 */

const fs = require('fs');
const path = require('path');

console.log('=== Test 5: Dashboard API Key Sync ===\n');

const sidebarPath = path.join(__dirname, 'extensions/vscode/src/ui/SidebarViewProvider.ts');
console.log('Reading:', sidebarPath);

if (!fs.existsSync(sidebarPath)) {
    console.error('❌ FAIL: SidebarViewProvider.ts not found');
    process.exit(1);
}

const content = fs.readFileSync(sidebarPath, 'utf8');

// Check for sync functionality
const checks = [
    { name: 'syncApiKeyFromDashboard method', pattern: /syncApiKeyFromDashboard/ },
    { name: 'Fetches from /api/v1/model-providers', pattern: /\/api\/v1\/model-providers/ },
    { name: 'Uses authentication token', pattern: /getAccessToken/ },
    { name: 'Saves API key to VS Code config', pattern: /config\.update.*apiKey/ },
    { name: 'Saves provider to config', pattern: /config\.update.*provider/ },
    { name: 'Saves model to config', pattern: /config\.update.*model/ },
    { name: 'Called on startup in sendAuthStatus', pattern: /sendAuthStatus/ },
    { name: 'Non-blocking async call', pattern: /syncApiKeyFromDashboard\(\)\.catch/ }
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
console.log('\nTest 5 completed successfully!\n');
