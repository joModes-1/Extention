import { createHash } from 'crypto';

export function hashContent(
  content: string,
  language?: string,
  validatorVersion?: string,
  rulesHash?: string,
  privacyMode?: string
): string {
  const components = [
    content,
    language || '',
    validatorVersion || '',
    rulesHash || '',
    privacyMode || ''
  ];
  
  const combined = components.join(':');
  return createHash('sha256').update(combined).digest('hex');
}

export function generateCacheKey(
  hash: string,
  prefix: string = 'val'
): string {
  return `${prefix}:${hash}`;
}

export function hashRules(rules: Record<string, any>): string {
  const sorted = JSON.stringify(rules, Object.keys(rules).sort());
  return createHash('sha256').update(sorted).digest('hex').substring(0, 16);
}

export function simHash(content: string): string {
  // Simple similarity hash for near-duplicate detection
  const normalized = content
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  
  const chunks = normalized.match(/.{1,50}/g) || [];
  const hashes = chunks.map(chunk => 
    createHash('sha256').update(chunk).digest('hex').substring(0, 8)
  );
  
  return hashes.slice(0, 10).join('');
}
