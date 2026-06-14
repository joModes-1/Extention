/**
 * Functional Test: Credit System
 * Tests actual credit operations with mock data
 */

console.log('=== Functional Test: Credit System ===\n');

// Mock Credit model
const mockCredits = new Map();

class MockCreditService {
  static FREE_CREDITS = 100000;
  static INPUT_COST = 1;
  static OUTPUT_COST = 2;

  static async initializeUser(userId) {
    if (!mockCredits.has(userId)) {
      mockCredits.set(userId, {
        userId,
        creditBalance: this.FREE_CREDITS,
        planType: 'free',
        totalUsed: 0
      });
    }
    return mockCredits.get(userId);
  }

  static async checkCredits(userId, inputTokens, outputTokens) {
    const credit = mockCredits.get(userId);
    if (!credit) {
      await this.initializeUser(userId);
      return { allowed: true, balance: this.FREE_CREDITS };
    }

    const cost = (inputTokens * this.INPUT_COST) + (outputTokens * this.OUTPUT_COST);
    
    if (credit.creditBalance < cost) {
      return {
        allowed: false,
        balance: credit.creditBalance,
        reason: `Insufficient credits. Need ${cost}, have ${credit.creditBalance}.`
      };
    }

    return { allowed: true, balance: credit.creditBalance };
  }

  static async deductCredits(userId, inputTokens, outputTokens) {
    const cost = (inputTokens * this.INPUT_COST) + (outputTokens * this.OUTPUT_COST);
    const credit = mockCredits.get(userId);
    
    if (!credit || credit.creditBalance < cost) {
      return { success: false, newBalance: 0, deducted: 0 };
    }

    credit.creditBalance -= cost;
    credit.totalUsed += cost;
    
    return {
      success: true,
      newBalance: credit.creditBalance,
      deducted: cost
    };
  }

  static async getCreditInfo(userId) {
    return mockCredits.get(userId) || null;
  }
}

// Run tests
async function runTests() {
  let passed = 0;
  let failed = 0;

  // Test 1: Initialize user
  console.log('Test 1: Initialize new user...');
  const user1 = await MockCreditService.initializeUser('user-123');
  if (user1.creditBalance === 100000 && user1.planType === 'free') {
    console.log('✅ PASS: User gets 100k free credits');
    passed++;
  } else {
    console.log('❌ FAIL: Expected 100k credits, got', user1.creditBalance);
    failed++;
  }

  // Test 2: Check credits - sufficient
  console.log('\nTest 2: Check credits (sufficient)...');
  const check1 = await MockCreditService.checkCredits('user-123', 100, 100);
  if (check1.allowed && check1.balance === 100000) {
    console.log('✅ PASS: Credits sufficient, balance 100k');
    passed++;
  } else {
    console.log('❌ FAIL:', check1);
    failed++;
  }

  // Test 3: Deduct credits
  console.log('\nTest 3: Deduct credits...');
  const deduct1 = await MockCreditService.deductCredits('user-123', 100, 100);
  const expectedDeduction = (100 * 1) + (100 * 2); // 300
  if (deduct1.success && deduct1.deducted === expectedDeduction) {
    const remaining = 100000 - expectedDeduction;
    if (deduct1.newBalance === remaining) {
      console.log(`✅ PASS: Deducted ${deduct1.deducted}, remaining ${deduct1.newBalance}`);
      passed++;
    } else {
      console.log('❌ FAIL: Wrong balance, expected', remaining, 'got', deduct1.newBalance);
      failed++;
    }
  } else {
    console.log('❌ FAIL:', deduct1);
    failed++;
  }

  // Test 4: Check after deduction
  console.log('\nTest 4: Get credit info after deduction...');
  const info = await MockCreditService.getCreditInfo('user-123');
  if (info && info.totalUsed === 300) {
    console.log(`✅ PASS: Total used tracked: ${info.totalUsed}`);
    passed++;
  } else {
    console.log('❌ FAIL: Total used not tracked correctly');
    failed++;
  }

  // Test 5: Check insufficient credits
  console.log('\nTest 5: Check insufficient credits...');
  // Use up most credits first (big request: 30k input + 10k output = 50k cost)
  await MockCreditService.deductCredits('user-123', 30000, 10000); // 30k*1 + 10k*2 = 50k cost
  // Remaining: 99,700 - 50,000 = 49,700
  // Now try to use more than remaining
  const check2 = await MockCreditService.checkCredits('user-123', 20000, 20000); // 20k + 40k = 60k cost > 49k remaining
  if (!check2.allowed && check2.reason.includes('Insufficient')) {
    console.log('✅ PASS: Correctly rejects when credits insufficient');
    passed++;
  } else {
    console.log('❌ FAIL: Should have rejected, got', check2);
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
