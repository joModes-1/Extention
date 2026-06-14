/**
 * Test 4: Sidebar Auth UI Components
 * Verifies that SidebarViewProvider has inline API key form and auth states
 */

const fs = require('fs');
const path = require('path');

console.log('=== Test 4: Sidebar Auth UI Components ===\n');

const sidebarPath = path.join(__dirname, 'extensions/vscode/src/ui/SidebarViewProvider.ts');
console.log('Reading:', sidebarPath);

if (!fs.existsSync(sidebarPath)) {
    console.error('❌ FAIL: SidebarViewProvider.ts not found');
    process.exit(1);
}

const content = fs.readFileSync(sidebarPath, 'utf8');

// Check for key UI components
const checks = [
    { name: 'Inline API key form', pattern: /api-provider.*select|api-key-input/ },
    { name: 'Fetch Models button', pattern: /fetchModels/ },
    { name: 'Model selection dropdown', pattern: /model-select/ },
    { name: 'Save API key method', pattern: /saveApiKey/ },
    { name: 'Show inline auth required method', pattern: /showInlineAuthRequired/ },
    { name: 'Auth state 1: Not logged in', pattern: /auth-not-logged-in/ },
    { name: 'Auth state 2: No API key', pattern: /auth-no-api-key/ },
    { name: 'Auth state 3: Authenticated', pattern: /auth-authenticated/ },
    { name: 'Main auth required inline div', pattern: /main-auth-required/ }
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

// Check for fetchModels and saveApiKey implementations
if (content.includes('async fetchModels') && content.includes('async saveApiKey')) {
    console.log('✅ PASS: fetchModels and saveApiKey methods implemented');
    passed++;
} else {
    console.error('❌ FAIL: Methods not properly implemented');
}

if (passed < checks.length) {
    console.error(`\n❌ FAIL: Only ${passed}/${checks.length + 1} checks passed`);
    process.exit(1);
}

console.log(`\n✅ All ${passed} checks passed!`);
console.log('\nTest 4 completed successfully!\n');
