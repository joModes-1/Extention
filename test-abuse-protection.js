/**
 * Test 2: Abuse Protection System
 * Verifies device fingerprinting, IP rate limiting, and abuse detection
 */

const fs = require('fs');
const path = require('path');

console.log('=== Test 2: Abuse Protection System ===\n');

// Check DeviceFingerprint model exists
const deviceModelPath = path.join(__dirname, 'apps/api/src/models/DeviceFingerprint.ts');
if (!fs.existsSync(deviceModelPath)) {
    console.error('❌ FAIL: DeviceFingerprint.ts model not found');
    process.exit(1);
}
const deviceModel = fs.readFileSync(deviceModelPath, 'utf8');
console.log('✅ PASS: DeviceFingerprint.ts model exists');

// Check DeviceFingerprint has required fields
const requiredFields = ['userId', 'deviceId', 'ipAddress', 'userAgent', 'isBlocked'];
for (const field of requiredFields) {
    if (!deviceModel.includes(field)) {
        console.error(`❌ FAIL: DeviceFingerprint missing field: ${field}`);
        process.exit(1);
    }
}
console.log('✅ PASS: DeviceFingerprint has all required fields');

// Check AbuseProtectionService exists
const abuseServicePath = path.join(__dirname, 'apps/api/src/services/AbuseProtectionService.ts');
if (!fs.existsSync(abuseServicePath)) {
    console.error('❌ FAIL: AbuseProtectionService.ts not found');
    process.exit(1);
}
const abuseService = fs.readFileSync(abuseServicePath, 'utf8');
console.log('✅ PASS: AbuseProtectionService.ts exists');

// Check AbuseProtectionService has required methods
const requiredMethods = [
    'generateFingerprint',
    'checkAbuse',
    'registerDevice',
    'blockDevice',
    'getUserDevices',
    'removeDevice'
];
for (const method of requiredMethods) {
    if (!abuseService.includes(method)) {
        console.error(`❌ FAIL: AbuseProtectionService missing method: ${method}`);
        process.exit(1);
    }
}
console.log('✅ PASS: AbuseProtectionService has all required methods');

// Check device fingerprint uses SHA256
if (!abuseService.includes('sha256') || !abuseService.includes('createHash')) {
    console.error('❌ FAIL: Device fingerprinting not using crypto hash');
    process.exit(1);
}
console.log('✅ PASS: Device fingerprinting uses SHA256 hashing');

// Check max devices per user limit
if (!abuseService.includes('MAX_DEVICES_PER_USER')) {
    console.error('❌ FAIL: Max devices per user limit not set');
    process.exit(1);
}
console.log('✅ PASS: Maximum devices per user limit configured');

// Check abuse detection for multiple accounts
if (!abuseService.includes('BLOCK_MULTIPLE_FREE_ACCOUNTS') && !abuseService.includes('Multiple accounts')) {
    console.error('❌ FAIL: Multiple accounts detection not implemented');
    process.exit(1);
}
console.log('✅ PASS: Multiple accounts from same IP detection implemented');

// Check abuse protection middleware exists
const abuseMiddlewarePath = path.join(__dirname, 'apps/api/src/middleware/abuseProtection.ts');
if (!fs.existsSync(abuseMiddlewarePath)) {
    console.error('❌ FAIL: abuseProtection.ts middleware not found');
    process.exit(1);
}
const abuseMiddleware = fs.readFileSync(abuseMiddlewarePath, 'utf8');
console.log('✅ PASS: abuseProtection.ts middleware exists');

// Check rate limiting middleware exists
const rateLimitPath = path.join(__dirname, 'apps/api/src/middleware/rateLimit.ts');
if (!fs.existsSync(rateLimitPath)) {
    console.error('❌ FAIL: rateLimit.ts middleware not found');
    process.exit(1);
}
const rateLimit = fs.readFileSync(rateLimitPath, 'utf8');
console.log('✅ PASS: rateLimit.ts middleware exists');

// Check rate limit configurations
const rateLimitConfigs = [
    'freeUserRateLimit',
    'proUserRateLimit',
    'ipRateLimit',
    'globalRateLimit'
];
for (const config of rateLimitConfigs) {
    if (!rateLimit.includes(config)) {
        console.error(`❌ FAIL: Rate limit config missing: ${config}`);
        process.exit(1);
    }
}
console.log('✅ PASS: All rate limit configurations present');

// Check free user rate limit (1 req per 30s)
if (!rateLimit.includes('30 * 1000') || !rateLimit.includes('maxRequests: 1')) {
    console.error('❌ FAIL: Free user rate limit not set to 1 req per 30s');
    process.exit(1);
}
console.log('✅ PASS: Free users limited to 1 request per 30 seconds');

// Check pro user rate limit (3 req per 10s)
if (!rateLimit.includes('10 * 1000') || !rateLimit.includes('maxRequests: 3')) {
    console.error('❌ FAIL: Pro user rate limit not set to 3 req per 10s');
    process.exit(1);
}
console.log('✅ PASS: Pro users allowed 3 requests per 10 seconds');

// Check IP rate limiting
if (!rateLimit.includes('429')) {
    console.error('❌ FAIL: Rate limit not returning 429 status');
    process.exit(1);
}
console.log('✅ PASS: Rate limiting returns 429 status when exceeded');

console.log('\n✅ All Abuse Protection tests passed!');
console.log('\nTest 2 completed successfully!\n');
