"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.hashContent = hashContent;
exports.generateCacheKey = generateCacheKey;
exports.hashRules = hashRules;
exports.simHash = simHash;
const crypto_1 = require("crypto");
function hashContent(content, language, validatorVersion, rulesHash, privacyMode) {
    const components = [
        content,
        language || '',
        validatorVersion || '',
        rulesHash || '',
        privacyMode || ''
    ];
    const combined = components.join(':');
    return (0, crypto_1.createHash)('sha256').update(combined).digest('hex');
}
function generateCacheKey(hash, prefix = 'val') {
    return `${prefix}:${hash}`;
}
function hashRules(rules) {
    const sorted = JSON.stringify(rules, Object.keys(rules).sort());
    return (0, crypto_1.createHash)('sha256').update(sorted).digest('hex').substring(0, 16);
}
function simHash(content) {
    // Simple similarity hash for near-duplicate detection
    const normalized = content
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
    const chunks = normalized.match(/.{1,50}/g) || [];
    const hashes = chunks.map(chunk => (0, crypto_1.createHash)('sha256').update(chunk).digest('hex').substring(0, 8));
    return hashes.slice(0, 10).join('');
}
//# sourceMappingURL=hash.js.map