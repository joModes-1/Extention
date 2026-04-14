/**
 * Hash an API key for secure storage.
 * Uses HMAC-SHA256 with a secret to prevent rainbow table attacks.
 */
export declare function hashApiKey(apiKey: string): string;
/**
 * Verify an API key against a stored hash.
 */
export declare function verifyApiKey(apiKey: string, hash: string): boolean;
/**
 * Generate a cryptographically secure API key.
 * Returns a key with high entropy and no predictable prefix.
 */
export declare function generateApiKey(): string;
//# sourceMappingURL=crypto.d.ts.map