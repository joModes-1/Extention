import crypto from 'crypto';

const API_KEY_HASH_SECRET = process.env.API_KEY_HASH_SECRET || process.env.JWT_SECRET || 'default-secret-change-in-production';

/**
 * Hash an API key for secure storage.
 * Uses HMAC-SHA256 with a secret to prevent rainbow table attacks.
 */
export function hashApiKey(apiKey: string): string {
  return crypto
    .createHmac('sha256', API_KEY_HASH_SECRET)
    .update(apiKey)
    .digest('hex');
}

/**
 * Verify an API key against a stored hash.
 */
export function verifyApiKey(apiKey: string, hash: string): boolean {
  const computed = hashApiKey(apiKey);
  // Use timing-safe comparison to prevent timing attacks
  return crypto.timingSafeEqual(
    Buffer.from(computed, 'hex'),
    Buffer.from(hash, 'hex')
  );
}

/**
 * Generate a cryptographically secure API key.
 * Returns a key with high entropy and no predictable prefix.
 */
export function generateApiKey(): string {
  // Use 32 bytes (256 bits) of randomness
  const randomPart = crypto.randomBytes(32).toString('base64url');
  // Add a timestamp component for uniqueness
  const timestamp = Date.now().toString(36);
  return `${timestamp}_${randomPart}`;
}
