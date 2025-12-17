"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.NearDuplicateDetector = exports.CacheKeyBuilder = void 0;
exports.getCacheTTL = getCacheTTL;
exports.shouldCache = shouldCache;
class CacheKeyBuilder {
    components = [];
    add(component) {
        if (component) {
            this.components.push(component);
        }
        return this;
    }
    build(prefix = 'cache') {
        return `${prefix}:${this.components.join(':')}`;
    }
}
exports.CacheKeyBuilder = CacheKeyBuilder;
function getCacheTTL(type, config) {
    const defaults = {
        default: 24 * 60 * 60, // 24 hours
        security: 2 * 60 * 60, // 2 hours
        ai: 6 * 60 * 60, // 6 hours
        user: 60 * 60 // 1 hour
    };
    return config?.[type] || defaults[type] || defaults.default;
}
function shouldCache(privacyMode, contentType) {
    if (privacyMode === 'local-only' && contentType === 'ai') {
        return false;
    }
    if (privacyMode === 'enterprise' && contentType === 'external') {
        return false;
    }
    return true;
}
class NearDuplicateDetector {
    threshold;
    constructor(threshold = 0.9) {
        this.threshold = threshold;
    }
    similarity(hash1, hash2) {
        if (hash1 === hash2)
            return 1.0;
        const chunks1 = hash1.match(/.{8}/g) || [];
        const chunks2 = hash2.match(/.{8}/g) || [];
        if (chunks1.length === 0 || chunks2.length === 0)
            return 0;
        const set1 = new Set(chunks1);
        const set2 = new Set(chunks2);
        const intersection = new Set([...set1].filter(x => set2.has(x)));
        const union = new Set([...set1, ...set2]);
        return intersection.size / union.size;
    }
    isNearDuplicate(hash1, hash2) {
        return this.similarity(hash1, hash2) >= this.threshold;
    }
}
exports.NearDuplicateDetector = NearDuplicateDetector;
//# sourceMappingURL=cache.js.map