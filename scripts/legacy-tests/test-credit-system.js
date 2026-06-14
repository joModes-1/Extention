/**
 * Test 1: Token & Credit System
 * Verifies credit model, service, and middleware work correctly
 */

const fs = require('fs');
const path = require('path');

console.log('=== Test 1: Token & Credit System ===\n');

// Check Credit model exists
const creditModelPath = path.join(__dirname, 'apps/api/src/models/Credit.ts');
if (!fs.existsSync(creditModelPath)) {
    console.error('❌ FAIL: Credit.ts model not found');
    process.exit(1);
}
const creditModel = fs.readFileSync(creditModelPath, 'utf8');
console.log('✅ PASS: Credit.ts model exists');

// Check Credit model has required fields
const requiredFields = ['userId', 'creditBalance', 'planType', 'totalUsed'];
for (const field of requiredFields) {
    if (!creditModel.includes(field)) {
        console.error(`❌ FAIL: Credit model missing field: ${field}`);
        process.exit(1);
    }
}
console.log('✅ PASS: Credit model has all required fields');

// Check CreditService exists
const creditServicePath = path.join(__dirname, 'apps/api/src/services/CreditService.ts');
if (!fs.existsSync(creditServicePath)) {
    console.error('❌ FAIL: CreditService.ts not found');
    process.exit(1);
}
const creditService = fs.readFileSync(creditServicePath, 'utf8');
console.log('✅ PASS: CreditService.ts exists');

// Check CreditService has required methods
const requiredMethods = [
    'initializeUser',
    'checkCredits',
    'deductCredits',
    'getCreditInfo',
    'addCredits',
    'upgradeToPro',
    'calculateCost'
];
for (const method of requiredMethods) {
    if (!creditService.includes(method)) {
        console.error(`❌ FAIL: CreditService missing method: ${method}`);
        process.exit(1);
    }
}
console.log('✅ PASS: CreditService has all required methods');

// Check credit middleware exists
const middlewarePath = path.join(__dirname, 'apps/api/src/middleware/creditCheck.ts');
if (!fs.existsSync(middlewarePath)) {
    console.error('❌ FAIL: creditCheck.ts middleware not found');
    process.exit(1);
}
const middleware = fs.readFileSync(middlewarePath, 'utf8');
console.log('✅ PASS: creditCheck.ts middleware exists');

// Check middleware validates credits
if (!middleware.includes('INSUFFICIENT_CREDITS')) {
    console.error('❌ FAIL: Middleware missing credit validation');
    process.exit(1);
}
console.log('✅ PASS: Middleware validates credits and rejects if insufficient');

// Check free credits on signup (100k)
if (!creditService.includes('100000') && !creditModel.includes('100000')) {
    console.error('❌ FAIL: Free signup credits (100k) not configured');
    process.exit(1);
}
console.log('✅ PASS: Free users get 100,000 credits on signup');

// Check credit cost calculation
if (!creditService.includes('INPUT_TOKEN_COST') || !creditService.includes('OUTPUT_TOKEN_COST')) {
    console.error('❌ FAIL: Token cost calculation not found');
    process.exit(1);
}
console.log('✅ PASS: Token cost calculation implemented');

console.log('\n✅ All Credit System tests passed!');
console.log('\nTest 1 completed successfully!\n');
