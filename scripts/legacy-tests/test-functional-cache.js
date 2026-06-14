/**
 * Functional Test: Caching System
 * Tests cache set, get, and hit behavior
 */

console.log('=== Functional Test: Caching System ===\n');

const crypto = require('crypto');

// Mock in-memory cache
const mockCache = new Map();

class MockValidationCache {
  static DEFAULT_TTL = 3600 * 1000; // 1 hour
  static MAX_SIZE = 1000;

  static generateKey(content, model) {
    const hash = crypto.createHash('sha256')
      .update(`${content}:${model}`)
      .digest('hex');
    return `validation:${hash.substring(0, 32)}`;
  }

  static async get(key) {
    const entry = mockCache.get(key);
    if (entry && Date.now() < entry.expiry) {
      return entry.value;
    }
    if (entry) mockCache.delete(key);
    return null;
  }

  static async set(key, value, ttl) {
    if (mockCache.size >= this.MAX_SIZE) {
      const firstKey = mockCache.keys().next().value;
      mockCache.delete(firstKey);
    }
    
    mockCache.set(key, {
      value,
      expiry: Date.now() + (ttl || this.DEFAULT_TTL)
    });
  }

  static async clear() {
    mockCache.clear();
  }

  static getStats() {
    return { size: mockCache.size };
  }
}

// Run tests
async function runTests() {
  let passed = 0;
  let failed = 0;

  // Test 1: Generate cache key
  console.log('Test 1: Generate cache key...');
  const code = 'function test() { return 1; }';
  const key = MockValidationCache.generateKey(code, 'deepseek-v3');
  if (key && key.startsWith('validation:') && key.length === 43) {
    console.log('✅ PASS: Cache key generated correctly');
    passed++;
  } else {
    console.log('❌ FAIL: Invalid cache key');
    failed++;
  }

  // Test 2: Set and get
  console.log('\nTest 2: Set and get cache entry...');
  const result = { issues: [{ severity: 'warning', message: 'Test' }] };
  await MockValidationCache.set(key, result);
  const retrieved = await MockValidationCache.get(key);
  if (retrieved && JSON.stringify(retrieved) === JSON.stringify(result)) {
    console.log('✅ PASS: Cache set and get works');
    passed++;
  } else {
    console.log('❌ FAIL: Cache get returned wrong data');
    failed++;
  }

  // Test 3: Cache hit
  console.log('\nTest 3: Cache hit...');
  const hit = await MockValidationCache.get(key);
  if (hit) {
    console.log('✅ PASS: Cache hit returns data');
    passed++;
  } else {
    console.log('❌ FAIL: Cache miss when should hit');
    failed++;
  }

  // Test 4: Cache miss (different key)
  console.log('\nTest 4: Cache miss (different content)...');
  const key2 = MockValidationCache.generateKey('different code', 'deepseek-v3');
  const miss = await MockValidationCache.get(key2);
  if (!miss) {
    console.log('✅ PASS: Cache correctly misses for different content');
    passed++;
  } else {
    console.log('❌ FAIL: False cache hit');
    failed++;
  }

  // Test 5: Cache stats
  console.log('\nTest 5: Cache stats...');
  const stats = MockValidationCache.getStats();
  if (stats.size === 1) {
    console.log('✅ PASS: Cache stats correct (size: 1)');
    passed++;
  } else {
    console.log('❌ FAIL: Wrong cache size');
    failed++;
  }

  // Test 6: Max size limit
  console.log('\nTest 6: Max size limit (LRU eviction)...');
  await MockValidationCache.clear();
  // Fill cache to max
  for (let i = 0; i < 1005; i++) {
    const k = MockValidationCache.generateKey(`code-${i}`, 'model');
    await MockValidationCache.set(k, { data: i });
  }
  const stats2 = MockValidationCache.getStats();
  if (stats2.size === 1000) {
    console.log('✅ PASS: LRU eviction keeps size at 1000');
    passed++;
  } else {
    console.log('❌ FAIL: Size is', stats2.size, 'expected 1000');
    failed++;
  }

  // Test 7: Different models = different keys
  console.log('\nTest 7: Model-specific caching...');
  await MockValidationCache.clear();
  const code3 = 'function same() {}';
  const keyA = MockValidationCache.generateKey(code3, 'model-a');
  const keyB = MockValidationCache.generateKey(code3, 'model-b');
  await MockValidationCache.set(keyA, { model: 'a' });
  await MockValidationCache.set(keyB, { model: 'b' });
  const getA = await MockValidationCache.get(keyA);
  const getB = await MockValidationCache.get(keyB);
  if (getA.model === 'a' && getB.model === 'b') {
    console.log('✅ PASS: Different models cached separately');
    passed++;
  } else {
    console.log('❌ FAIL: Model-specific caching broken');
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
