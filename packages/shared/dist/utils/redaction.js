"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.redactSensitiveData = redactSensitiveData;
exports.detectSensitiveContent = detectSensitiveContent;
exports.truncateLargeData = truncateLargeData;
// Patterns for sensitive data
const SENSITIVE_PATTERNS = [
    // API Keys
    /(?:api[_-]?key|apikey|api_secret)[\s:="']*([a-zA-Z0-9_\-]{20,})/gi,
    // AWS Keys
    /(?:AKIA|A3T|AGPA|AIDA|AROA|AIPA|ANPA|ANVA|ASIA)[A-Z0-9]{16}/g,
    // JWT tokens
    /eyJ[a-zA-Z0-9_-]+\.eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+/g,
    // Private keys
    /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----[\s\S]+?-----END (?:RSA |EC )?PRIVATE KEY-----/g,
    // Database URLs
    /(?:mongodb|postgres|mysql|redis):\/\/[^:]+:[^@]+@[^\s]+/gi,
    // Email addresses (configurable)
    /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,
    // Credit card numbers
    /\b(?:\d{4}[\s-]?){3}\d{4}\b/g,
    // Phone numbers
    /\b(?:\+?1?[\s-]?)?\(?[0-9]{3}\)?[\s-]?[0-9]{3}[\s-]?[0-9]{4}\b/g,
    // Social Security Numbers
    /\b\d{3}-\d{2}-\d{4}\b/g,
    // Generic secrets
    /((?:password|passwd|pwd|secret|token)[\s:="']*)([a-zA-Z0-9_\-]{20,})/gi
];
function redactSensitiveData(content, options = {}) {
    let redactedContent = content;
    let redactionCount = 0;
    const redactedTypes = new Set();
    const replacement = options.replacement || '[REDACTED]';
    // Apply standard patterns
    for (const pattern of SENSITIVE_PATTERNS) {
        const matches = redactedContent.match(pattern);
        if (matches) {
            redactionCount += matches.length;
            redactedTypes.add(getPatternType(pattern));
            if (pattern === SENSITIVE_PATTERNS[SENSITIVE_PATTERNS.length - 1]) {
                redactedContent = redactedContent.replace(pattern, `$1${replacement}`);
            }
            else {
                redactedContent = redactedContent.replace(pattern, replacement);
            }
        }
    }
    // Apply custom patterns
    if (options.customPatterns) {
        for (const pattern of options.customPatterns) {
            const matches = redactedContent.match(pattern);
            if (matches) {
                redactionCount += matches.length;
                redactedTypes.add('custom');
                redactedContent = redactedContent.replace(pattern, replacement);
            }
        }
    }
    // Conditional redactions
    if (!options.redactEmails) {
        // Restore emails if not requested to redact
        // (Implementation would need to track original values)
    }
    return {
        content: redactedContent,
        redactionCount,
        redactedTypes: Array.from(redactedTypes)
    };
}
function getPatternType(pattern) {
    const source = pattern.source.toLowerCase();
    if (source.includes('api'))
        return 'api_key';
    if (source.includes('akia'))
        return 'aws_key';
    if (source.includes('eyj'))
        return 'jwt';
    if (source.includes('private key'))
        return 'private_key';
    if (source.includes('mongodb'))
        return 'database_url';
    if (source.includes('@'))
        return 'email';
    if (source.includes('password'))
        return 'password';
    return 'sensitive';
}
function detectSensitiveContent(content) {
    for (const pattern of SENSITIVE_PATTERNS) {
        // CRITICAL FIX: Reset lastIndex to prevent state pollution from previous matches
        // RegExp with 'g' flag maintains state via lastIndex property
        // Without this reset, subsequent calls may start matching from wrong position
        pattern.lastIndex = 0;
        if (pattern.test(content)) {
            return true;
        }
    }
    return false;
}
function truncateLargeData(content, maxLength = 10000, preserveContext = 500) {
    if (content.length <= maxLength) {
        return content;
    }
    const start = content.substring(0, preserveContext);
    const end = content.substring(content.length - preserveContext);
    const truncatedBytes = content.length - maxLength;
    return `${start}\n[... ${truncatedBytes} bytes truncated ...]\n${end}`;
}
//# sourceMappingURL=redaction.js.map