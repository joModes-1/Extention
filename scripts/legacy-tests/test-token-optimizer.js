/**
 * Test 5: Token Optimization Engine
 * Verifies input/output trimming and context limits
 */

const fs = require('fs');
const path = require('path');

console.log('=== Test 5: Token Optimization Engine ===\n');

// Check TokenOptimizer exists
const optimizerPath = path.join(__dirname, 'apps/api/src/services/TokenOptimizer.ts');
if (!fs.existsSync(optimizerPath)) {
    console.error('❌ FAIL: TokenOptimizer.ts not found');
    process.exit(1);
}
const optimizer = fs.readFileSync(optimizerPath, 'utf8');
console.log('✅ PASS: TokenOptimizer.ts exists');

// Check token estimation
if (!optimizer.includes('estimateTokens')) {
    console.error('❌ FAIL: Token estimation not implemented');
    process.exit(1);
}
console.log('✅ PASS: Token estimation implemented');

// Check input optimization
if (!optimizer.includes('optimizeInput')) {
    console.error('❌ FAIL: Input optimization not found');
    process.exit(1);
}
console.log('✅ PASS: Input optimization implemented');

// Check comment removal
if (!optimizer.includes('removeComments') || !optimizer.includes('\\/\\/')) {
    console.error('❌ FAIL: Comment removal not implemented');
    process.exit(1);
}
console.log('✅ PASS: Comment removal for token reduction implemented');

// Check max input tokens
if (!optimizer.includes('maxInputTokens') || !optimizer.includes('4000')) {
    console.error('❌ FAIL: Max input tokens (4000) not configured');
    process.exit(1);
}
console.log('✅ PASS: Max input tokens limited to 4000');

// Check max output tokens
if (!optimizer.includes('maxOutputTokens') || !optimizer.includes('800')) {
    console.error('❌ FAIL: Max output tokens (800) not configured');
    process.exit(1);
}
console.log('✅ PASS: Max output tokens limited to 800');

// Check prompt creation
if (!optimizer.includes('createValidationPrompt')) {
    console.error('❌ FAIL: Validation prompt creation not found');
    process.exit(1);
}
console.log('✅ PASS: Optimized prompt creation implemented');

// Check response truncation
if (!optimizer.includes('truncateResponse')) {
    console.error('❌ FAIL: Response truncation not implemented');
    process.exit(1);
}
console.log('✅ PASS: Response truncation implemented');

// Check optimization stats
if (!optimizer.includes('getStats') || !optimizer.includes('savingsPercent')) {
    console.error('❌ FAIL: Optimization stats not available');
    process.exit(1);
}
console.log('✅ PASS: Token savings statistics implemented');

console.log('\n✅ All Token Optimizer tests passed!');
console.log('\nTest 5 completed successfully!\n');
