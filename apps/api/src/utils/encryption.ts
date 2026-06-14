import crypto from 'crypto';

const ALGORITHM = 'aes-256-gcm' as const;

// ENCRYPTION_KEY must be a 64-char hex string (32 bytes).
// If unset, new writes are stored as plaintext with a warning and existing
// plaintext values still decrypt correctly — allowing gradual migration.
// Set it before storing any BYOK keys in production (S-07).
const KEY_HEX = process.env.ENCRYPTION_KEY;
const KEY: Buffer | null = (() => {
  if (!KEY_HEX) return null;
  if (KEY_HEX.length !== 64 || !/^[0-9a-fA-F]+$/.test(KEY_HEX)) {
    throw new Error('ENCRYPTION_KEY must be a 64-character hex string');
  }
  return Buffer.from(KEY_HEX, 'hex');
})();

/** Wire format: "<12-byte-iv-hex>:<ciphertext-hex>:<16-byte-tag-hex>" */
const ENCRYPTED_RE = /^[0-9a-f]{24}:[0-9a-f]+:[0-9a-f]{32}$/i;

export function isEncrypted(value: string): boolean {
  return ENCRYPTED_RE.test(value);
}

/**
 * Encrypt a plaintext string with AES-256-GCM.
 * Returns the plaintext unchanged (with a console.warn) if ENCRYPTION_KEY is not set.
 */
export function encrypt(plaintext: string): string {
  if (!KEY) {
    console.warn('[encryption] ENCRYPTION_KEY not set — storing API key in plaintext. Set ENCRYPTION_KEY in production.');
    return plaintext;
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, KEY, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${ciphertext.toString('hex')}:${tag.toString('hex')}`;
}

/**
 * Decrypt a value produced by encrypt().
 * If the value is not in encrypted format (plaintext legacy record), returns it as-is.
 * This allows existing plaintext keys to continue working until migrated.
 */
export function decrypt(value: string): string {
  if (!isEncrypted(value)) {
    // Legacy plaintext — return as-is for backward compatibility.
    return value;
  }
  if (!KEY) {
    throw new Error('ENCRYPTION_KEY must be set to decrypt stored API keys');
  }
  const [ivHex, ctHex, tagHex] = value.split(':');
  const iv = Buffer.from(ivHex, 'hex');
  const ciphertext = Buffer.from(ctHex, 'hex');
  const tag = Buffer.from(tagHex, 'hex');
  const decipher = crypto.createDecipheriv(ALGORITHM, KEY, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

/**
 * Return a masked representation safe to send to the browser.
 * Shows only the last 4 chars: "...abcd"
 */
export function maskKey(value: string): string {
  // Decrypt first so we mask the real key, not the ciphertext.
  let plain = value;
  try { plain = decrypt(value); } catch { /* use raw if decrypt fails */ }
  if (plain.length <= 4) return '****';
  return `...${plain.slice(-4)}`;
}
