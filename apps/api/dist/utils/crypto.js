"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.hashApiKey = hashApiKey;
exports.verifyApiKey = verifyApiKey;
exports.generateApiKey = generateApiKey;
const crypto_1 = __importDefault(require("crypto"));
const API_KEY_HASH_SECRET = process.env.API_KEY_HASH_SECRET || process.env.JWT_SECRET || 'default-secret-change-in-production';
/**
 * Hash an API key for secure storage.
 * Uses HMAC-SHA256 with a secret to prevent rainbow table attacks.
 */
function hashApiKey(apiKey) {
    return crypto_1.default
        .createHmac('sha256', API_KEY_HASH_SECRET)
        .update(apiKey)
        .digest('hex');
}
/**
 * Verify an API key against a stored hash.
 */
function verifyApiKey(apiKey, hash) {
    const computed = hashApiKey(apiKey);
    // Use timing-safe comparison to prevent timing attacks
    return crypto_1.default.timingSafeEqual(Buffer.from(computed, 'hex'), Buffer.from(hash, 'hex'));
}
/**
 * Generate a cryptographically secure API key.
 * Returns a key with high entropy and no predictable prefix.
 */
function generateApiKey() {
    // Use 32 bytes (256 bits) of randomness
    const randomPart = crypto_1.default.randomBytes(32).toString('base64url');
    // Add a timestamp component for uniqueness
    const timestamp = Date.now().toString(36);
    return `${timestamp}_${randomPart}`;
}
//# sourceMappingURL=crypto.js.map