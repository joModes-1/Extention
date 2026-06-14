/**
 * Functional Test: Token Optimizer
 * Tests input optimization and token reduction
 */

console.log('=== Functional Test: Token Optimizer ===\n');

class MockTokenOptimizer {
  static CHARS_PER_TOKEN = 4;

  static estimateTokens(text) {
    return Math.ceil(text.length / this.CHARS_PER_TOKEN);
  }

  static optimizeInput(code, options = {}) {
    const maxInputTokens = options.maxInputTokens || 4000;
    let optimized = code;
    let originalTokens = this.estimateTokens(code);

    // Remove single-line comments
    optimized = optimized.replace(/\/\/.*$/gm, '');
    // Remove multi-line comments
    optimized = optimized.replace(/\/\*[\s\S]*?\*\//g, '');

    // Trim whitespace
    optimized = optimized
      .replace(/\n\s*\n/g, '\n')
      .replace(/[ \t]+/g, ' ')
      .trim();

    // Truncate if too long
    if (this.estimateTokens(optimized) > maxInputTokens) {
      const maxChars = maxInputTokens * this.CHARS_PER_TOKEN;
      optimized = optimized.substring(0, maxChars);
      optimized += '\n\n[Content truncated]';
    }

    const optimizedTokens = this.estimateTokens(optimized);
    const savings = originalTokens - optimizedTokens;

    return {
      optimized,
      originalTokens,
      optimizedTokens,
      savings
    };
  }

  static getStats(original, optimized) {
    const originalTokens = this.estimateTokens(original);
    const optimizedTokens = this.estimateTokens(optimized);
    const savingsPercent = ((originalTokens - optimizedTokens) / originalTokens) * 100;

    return {
      originalTokens,
      optimizedTokens,
      savingsPercent: Math.round(savingsPercent * 100) / 100
    };
  }
}

// Run tests
async function runTests() {
  let passed = 0;
  let failed = 0;

  // Test 1: Token estimation
  console.log('Test 1: Token estimation...');
  const text = 'function test() { return 1; }';
  const tokens = MockTokenOptimizer.estimateTokens(text);
  // 29 chars / 4 = 8 tokens
  if (tokens === 8) {
    console.log(`✅ PASS: Estimated ${tokens} tokens correctly`);
    passed++;
  } else {
    console.log(`❌ FAIL: Expected 8 tokens, got ${tokens}`);
    failed++;
  }

  // Test 2: Comment removal
  console.log('\nTest 2: Remove comments...');
  const codeWithComments = `
// This is a comment
function test() {
  /* Multi-line
     comment */
  return 1; // inline comment
}
`;
  const optimized = MockTokenOptimizer.optimizeInput(codeWithComments);
  if (!optimized.optimized.includes('//') && !optimized.optimized.includes('/*')) {
    console.log(`✅ PASS: Comments removed, saved ${optimized.savings} tokens`);
    passed++;
  } else {
    console.log('❌ FAIL: Comments still present');
    failed++;
  }

  // Test 3: Whitespace trimming
  console.log('\nTest 3: Trim whitespace...');
  const codeWithWhitespace = `

function    test(  )   {
    return   1;
}


`;
  const optimized2 = MockTokenOptimizer.optimizeInput(codeWithWhitespace);
  if (!optimized2.optimized.includes('    ') && !optimized2.optimized.includes('\n\n\n')) {
    console.log(`✅ PASS: Whitespace trimmed`);
    passed++;
  } else {
    console.log('❌ FAIL: Extra whitespace still present');
    failed++;
  }

  // Test 4: Content truncation
  console.log('\nTest 4: Content truncation...');
  const longCode = 'x'.repeat(20000); // 20k chars = ~5k tokens
  const optimized3 = MockTokenOptimizer.optimizeInput(longCode, { maxInputTokens: 1000 });
  // Allow slight overhead from truncation message (~6 tokens)
  if (optimized3.optimizedTokens <= 1010 && optimized3.optimized.includes('[Content truncated]')) {
    console.log(`✅ PASS: Content truncated to ${optimized3.optimizedTokens} tokens`);
    passed++;
  } else {
    console.log(`❌ FAIL: Not truncated, got ${optimized3.optimizedTokens} tokens`);
    failed++;
  }

  // Test 5: Savings calculation
  console.log('\nTest 5: Calculate savings...');
  const original = '// comment\nfunction test() { return 1; }';
  const opt = MockTokenOptimizer.optimizeInput(original);
  const stats = MockTokenOptimizer.getStats(original, opt.optimized);
  if (stats.savingsPercent > 0 && opt.savings === stats.originalTokens - stats.optimizedTokens) {
    console.log(`✅ PASS: ${stats.savingsPercent}% token savings`);
    passed++;
  } else {
    console.log('❌ FAIL: Savings calculation wrong');
    failed++;
  }

  // Test 6: Real code optimization
  console.log('\nTest 6: Real code optimization...');
  const realCode = `
// Import statements
import React from 'react';
import { useState } from 'react';

/**
 * Component description
 * This is a longer comment block
 * with multiple lines
 */
function MyComponent(props) {
  // State hook
  const [count, setCount] = useState(0);
  
  // Event handler
  const handleClick = () => {
    setCount(count + 1); // Increment
  };
  
  return (
    <div onClick={handleClick}>
      Count: {count}
    </div>
  );
}

export default MyComponent;
`;
  const optReal = MockTokenOptimizer.optimizeInput(realCode);
  const commentCount = (realCode.match(/\/\//g) || []).length + (realCode.match(/\/\*/g) || []).length;
  const savedPercent = (optReal.savings / optReal.originalTokens) * 100;
  
  if (savedPercent > 20) { // Should save at least 20%
    console.log(`✅ PASS: Real code optimized, saved ${savedPercent.toFixed(1)}% tokens`);
    passed++;
  } else {
    console.log(`❌ FAIL: Only saved ${savedPercent.toFixed(1)}%`);
    failed++;
  }

  // Summary
  console.log('\n═══════════════════════════════════════');
  console.log(`Tests: ${passed} passed, ${failed} failed`);
  console.log('═══════════════════════════════════════\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch(err => {
  console.error('Test error:', err);
  process.exit(1);
});
