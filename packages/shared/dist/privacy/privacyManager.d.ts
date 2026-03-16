export declare enum PrivacyMode {
    LOCAL_ONLY = "local_only",
    PRIVACY_ENHANCED = "privacy_enhanced",
    STANDARD = "standard"
}
export interface PrivacySettings {
    mode: PrivacyMode;
    allowThirdPartyAI: boolean;
    allowedAIProviders: string[];
    redactPII: boolean;
    redactPatterns: RegExp[];
    dataRetention: {
        enabled: boolean;
        days: number;
    };
    telemetry: {
        enabled: boolean;
        level: 'none' | 'minimal' | 'full';
    };
    localValidatorsOnly: boolean;
    encryptCache: boolean;
    anonymizeUserId: boolean;
}
export interface PIIDetectionResult {
    hasPII: boolean;
    types: string[];
    redactedContent?: string;
    locations: Array<{
        type: string;
        start: number;
        end: number;
        value: string;
    }>;
}
/**
 * Privacy Manager for AI Validator
 * Handles privacy controls, PII detection, and data redaction
 */
export declare class PrivacyManager {
    private settings;
    private piiPatterns;
    constructor(settings?: Partial<PrivacySettings>);
    /**
     * Initialize PII detection patterns
     */
    private initializePIIPatterns;
    /**
     * Check if content should be processed based on privacy settings
     */
    shouldProcessContent(validatorType: 'local' | 'ai' | 'hybrid', aiProvider?: string): boolean;
    /**
     * Detect PII in content
     */
    detectPII(content: string): PIIDetectionResult;
    /**
     * Redact PII from content
     */
    redactPII(content: string): string;
    /**
     * Get redacted value for a specific PII type
     */
    private getRedactedValue;
    /**
     * Sanitize data before external transmission
     */
    sanitizeForTransmission(data: any): any;
    /**
     * Recursively redact PII from object
     */
    private recursiveRedact;
    /**
     * Remove sensitive fields from object
     */
    private removeSensitiveFields;
    /**
     * Hash user ID for anonymization
     */
    private hashUserId;
    /**
     * Update privacy settings
     */
    updateSettings(updates: Partial<PrivacySettings>): void;
    /**
     * Get current privacy settings
     */
    getSettings(): Readonly<PrivacySettings>;
    /**
     * Check if telemetry is allowed
     */
    isTelemetryAllowed(): boolean;
    /**
     * Get data retention policy
     */
    getDataRetentionPolicy(): {
        enabled: boolean;
        days: number;
    };
    /**
     * Check if cache should be encrypted
     */
    shouldEncryptCache(): boolean;
    /**
     * Export privacy configuration for audit
     */
    exportConfiguration(): {
        mode: string;
        settings: PrivacySettings;
        piiTypesDetected: string[];
        timestamp: string;
    };
    /**
     * Validate privacy compliance
     */
    validateCompliance(standards?: string[]): {
        compliant: boolean;
        issues: string[];
    };
}
//# sourceMappingURL=privacyManager.d.ts.map