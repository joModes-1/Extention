/**
 * Functional Test: Abuse Protection
 * Tests device fingerprinting and abuse detection
 */

console.log('=== Functional Test: Abuse Protection ===\n');

const crypto = require('crypto');

// Mock storage
const mockDevices = new Map();
const mockBlockedDevices = new Set();

class MockAbuseProtection {
  static MAX_DEVICES_PER_USER = 5;

  static generateFingerprint(ip, userAgent, extensionId) {
    const str = `${ip}:${userAgent}:${extensionId || 'unknown'}`;
    return crypto.createHash('sha256').update(str).digest('hex').substring(0, 32);
  }

  static async checkAbuse(userId, ip, userAgent, extensionId) {
    const deviceId = this.generateFingerprint(ip, userAgent, extensionId);

    // Check if blocked
    if (mockBlockedDevices.has(deviceId)) {
      return { allowed: false, reason: 'Device blocked', deviceId };
    }

    // Check device limit
    const userDevices = Array.from(mockDevices.values()).filter(d => d.userId === userId);
    if (userDevices.length >= this.MAX_DEVICES_PER_USER) {
      return { allowed: false, reason: 'Max devices reached', deviceId };
    }

    // Check IP for multiple accounts (same IP, different user)
    const ipDevices = Array.from(mockDevices.values()).filter(d => d.ip === ip && d.userId !== userId);
    if (ipDevices.length >= 3) {
      return { allowed: false, reason: 'Multiple accounts from this IP', deviceId };
    }

    return { allowed: true, deviceId };
  }

  static async registerDevice(userId, ip, userAgent, extensionId) {
    const deviceId = this.generateFingerprint(ip, userAgent, extensionId);
    mockDevices.set(deviceId, {
      userId,
      deviceId,
      ip,
      userAgent,
      lastSeen: new Date()
    });
    return deviceId;
  }

  static async blockDevice(deviceId, reason) {
    mockBlockedDevices.add(deviceId);
    return true;
  }

  static async getUserDevices(userId) {
    return Array.from(mockDevices.values()).filter(d => d.userId === userId);
  }
}

// Run tests
async function runTests() {
  let passed = 0;
  let failed = 0;

  // Test 1: Generate fingerprint
  console.log('Test 1: Generate device fingerprint...');
  const fp1 = MockAbuseProtection.generateFingerprint('192.168.1.1', 'Mozilla/5.0', 'ext-123');
  if (fp1 && fp1.length === 32) {
    console.log('✅ PASS: Fingerprint generated (32 chars)');
    passed++;
  } else {
    console.log('❌ FAIL: Fingerprint not valid');
    failed++;
  }

  // Test 2: Register device and check
  console.log('\nTest 2: Register device...');
  const check1 = await MockAbuseProtection.checkAbuse('user-1', '192.168.1.1', 'Mozilla/5.0', 'ext-123');
  if (check1.allowed) {
    await MockAbuseProtection.registerDevice('user-1', '192.168.1.1', 'Mozilla/5.0', 'ext-123');
    console.log('✅ PASS: Device registered');
    passed++;
  } else {
    console.log('❌ FAIL:', check1);
    failed++;
  }

  // Test 3: Same device, same user (should allow)
  console.log('\nTest 3: Same device re-login...');
  const check2 = await MockAbuseProtection.checkAbuse('user-1', '192.168.1.1', 'Mozilla/5.0', 'ext-123');
  if (check2.allowed) {
    console.log('✅ PASS: Same device allowed');
    passed++;
  } else {
    console.log('❌ FAIL: Should allow same device');
    failed++;
  }

  // Test 4: Different device, same user (should allow up to 5)
  console.log('\nTest 4: Multiple devices per user...');
  for (let i = 2; i <= 5; i++) {
    await MockAbuseProtection.registerDevice('user-1', `192.168.1.${i}`, 'Mozilla/5.0', `ext-${i}`);
  }
  const devices = await MockAbuseProtection.getUserDevices('user-1');
  if (devices.length === 5) {
    console.log('✅ PASS: 5 devices registered');
    passed++;
  } else {
    console.log('❌ FAIL: Expected 5 devices, got', devices.length);
    failed++;
  }

  // Test 5: 6th device should be blocked
  console.log('\nTest 5: Max devices limit...');
  const check3 = await MockAbuseProtection.checkAbuse('user-1', '192.168.1.6', 'Mozilla/5.0', 'ext-6');
  if (!check3.allowed && check3.reason.includes('Max devices')) {
    console.log('✅ PASS: 6th device blocked');
    passed++;
  } else {
    console.log('❌ FAIL: Should block 6th device, got', check3);
    failed++;
  }

  // Test 6: Block device
  console.log('\nTest 6: Block device...');
  const deviceId = MockAbuseProtection.generateFingerprint('192.168.1.10', 'Mozilla/5.0', 'ext-bad');
  await MockAbuseProtection.blockDevice(deviceId, 'Abuse detected');
  const check4 = await MockAbuseProtection.checkAbuse('user-2', '192.168.1.10', 'Mozilla/5.0', 'ext-bad');
  if (!check4.allowed && check4.reason.includes('blocked')) {
    console.log('✅ PASS: Blocked device rejected');
    passed++;
  } else {
    console.log('❌ FAIL: Should block banned device');
    failed++;
  }

  // Test 7: Multiple accounts from same IP
  console.log('\nTest 7: Multi-account detection...');
  mockDevices.clear(); // Reset
  // Create 3 different users from same IP
  for (let i = 1; i <= 3; i++) {
    await MockAbuseProtection.registerDevice(`user-${i}`, '192.168.1.100', 'Mozilla/5.0', `ext-${i}`);
  }
  // 4th user from same IP should be blocked
  const check5 = await MockAbuseProtection.checkAbuse('user-4', '192.168.1.100', 'Mozilla/5.0', 'ext-4');
  if (!check5.allowed && check5.reason.includes('Multiple accounts')) {
    console.log('✅ PASS: Multi-account from same IP blocked');
    passed++;
  } else {
    console.log('❌ FAIL: Should detect multi-account, got', check5);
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
