export enum PrivacyMode {
  LOCAL_ONLY = 'local_only',
  PRIVACY_ENHANCED = 'privacy_enhanced',
  STANDARD = 'standard'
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
export class PrivacyManager {
  private settings: PrivacySettings;
  private piiPatterns: Map<string, RegExp>;

  constructor(settings?: Partial<PrivacySettings>) {
    this.settings = {
      mode: PrivacyMode.STANDARD,
      allowThirdPartyAI: true,
      allowedAIProviders: [],
      redactPII: true,
      redactPatterns: [],
      dataRetention: {
        enabled: true,
        days: 30
      },
      telemetry: {
        enabled: true,
        level: 'minimal'
      },
      localValidatorsOnly: false,
      encryptCache: false,
      anonymizeUserId: false,
      ...settings
    };

    this.piiPatterns = this.initializePIIPatterns();
  }

  /**
   * Initialize PII detection patterns
   */
  private initializePIIPatterns(): Map<string, RegExp> {
    const patterns = new Map<string, RegExp>();

    // Email addresses
    patterns.set('email', /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g);

    // Phone numbers (various formats)
    patterns.set('phone', /(\+?\d{1,3}[-.\s]?)?\(?\d{1,4}\)?[-.\s]?\d{1,4}[-.\s]?\d{1,9}/g);

    // Social Security Numbers (US)
    patterns.set('ssn', /\b\d{3}-\d{2}-\d{4}\b|\b\d{9}\b/g);

    // Credit card numbers
    patterns.set('creditCard', /\b(?:\d[ -]*?){13,16}\b/g);

    // IP addresses
    patterns.set('ipAddress', /\b(?:(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\b/g);

    // API keys (common patterns)
    patterns.set('apiKey', /\b(?:api[_-]?key|apikey|access[_-]?token)[\s:=]+["']?[a-zA-Z0-9\-_.]{20,}["']?\b/gi);

    // AWS Keys
    patterns.set('awsKey', /\b(?:AKIA[0-9A-Z]{16}|(?:aws[_-]?)?access[_-]?key[_-]?id[\s:=]+["']?[A-Z0-9]{20}["']?)\b/gi);

    // Private keys
    patterns.set('privateKey', /-----BEGIN (?:RSA )?PRIVATE KEY-----[\s\S]+?-----END (?:RSA )?PRIVATE KEY-----/g);

    // JWT tokens
    patterns.set('jwt', /\beyJ[A-Za-z0-9-_]+\.eyJ[A-Za-z0-9-_]+\.[A-Za-z0-9-_]+\b/g);

    // Database connection strings
    patterns.set('dbConnection', /(?:mongodb|mysql|postgresql|redis):\/\/[^\s]+/gi);

    // Add custom patterns from settings
    for (const pattern of this.settings.redactPatterns) {
      patterns.set(`custom_${patterns.size}`, pattern);
    }

    return patterns;
  }

  /**
   * Check if content should be processed based on privacy settings
   */
  public shouldProcessContent(
    validatorType: 'local' | 'ai' | 'hybrid',
    aiProvider?: string
  ): boolean {
    // Check if local-only mode is enabled
    if (this.settings.mode === PrivacyMode.LOCAL_ONLY || this.settings.localValidatorsOnly) {
      return validatorType === 'local';
    }

    // Check if AI validators are allowed
    if (validatorType === 'ai' || validatorType === 'hybrid') {
      if (!this.settings.allowThirdPartyAI) {
        return false;
      }

      // Check if specific AI provider is allowed
      if (aiProvider && this.settings.allowedAIProviders.length > 0) {
        return this.settings.allowedAIProviders.includes(aiProvider);
      }
    }

    return true;
  }

  /**
   * Detect PII in content
   */
  public detectPII(content: string): PIIDetectionResult {
    const result: PIIDetectionResult = {
      hasPII: false,
      types: [],
      locations: []
    };

    if (!this.settings.redactPII) {
      return result;
    }

    for (const [type, pattern] of this.piiPatterns) {
      const matches = content.matchAll(pattern);
      
      for (const match of matches) {
        result.hasPII = true;
        
        if (!result.types.includes(type)) {
          result.types.push(type);
        }

        result.locations.push({
          type,
          start: match.index!,
          end: match.index! + match[0].length,
          value: match[0]
        });
      }
    }

    return result;
  }

  /**
   * Redact PII from content
   */
  public redactPII(content: string): string {
    if (!this.settings.redactPII) {
      return content;
    }

    const detection = this.detectPII(content);
    
    if (!detection.hasPII) {
      return content;
    }

    let redactedContent = content;
    let offset = 0;
    
    // Sort locations by start position in reverse order
    // CRITICAL FIX: Filter out overlapping detections to prevent index corruption
    const sortedLocations = detection.locations
      .sort((a, b) => a.start - b.start)
      .filter((loc, idx, arr) => {
        // Remove overlapping detections - keep the larger one
        if (idx === 0) return true;
        const prev = arr[idx - 1];
        return loc.start >= prev.end; // No overlap
      })
      .sort((a, b) => b.start - a.start); // Reverse for safe replacement

    for (const location of sortedLocations) {
      const redactedValue = this.getRedactedValue(location.type, location.value);
      
      // CRITICAL FIX: Adjust indices based on accumulated offset
      // Each redaction changes the string length, so we must track offset
      const adjustedStart = location.start + offset;
      const adjustedEnd = location.end + offset;
      const lengthDiff = redactedValue.length - (location.end - location.start);
      
      redactedContent = 
        redactedContent.substring(0, adjustedStart) +
        redactedValue +
        redactedContent.substring(adjustedEnd);
      
      offset += lengthDiff;
    }

    return redactedContent;
  }

  /**
   * Get redacted value for a specific PII type
   */
  private getRedactedValue(type: string, value: string): string {
    switch (type) {
      case 'email':
        const emailParts = value.split('@');
        return `[REDACTED_EMAIL]@${emailParts[1] || 'domain.com'}`;
      
      case 'phone':
        return '[REDACTED_PHONE]';
      
      case 'ssn':
        return '[REDACTED_SSN]';
      
      case 'creditCard':
        return '[REDACTED_CC]';
      
      case 'ipAddress':
        return '[REDACTED_IP]';
      
      case 'apiKey':
      case 'awsKey':
        return '[REDACTED_KEY]';
      
      case 'privateKey':
        return '[REDACTED_PRIVATE_KEY]';
      
      case 'jwt':
        return '[REDACTED_JWT]';
      
      case 'dbConnection':
        return '[REDACTED_DB_CONNECTION]';
      
      default:
        return `[REDACTED_${type.toUpperCase()}]`;
    }
  }

  /**
   * Sanitize data before external transmission
   */
  public sanitizeForTransmission(data: any): any {
    if (this.settings.mode === PrivacyMode.LOCAL_ONLY) {
      throw new Error('Cannot transmit data in local-only mode');
    }

    // Deep clone to avoid modifying original
    const sanitized = JSON.parse(JSON.stringify(data));

    // Redact PII from string values
    this.recursiveRedact(sanitized);

    // Anonymize user ID if enabled
    if (this.settings.anonymizeUserId && sanitized.userId) {
      sanitized.userId = this.hashUserId(sanitized.userId);
    }

    // Remove sensitive fields
    this.removeSensitiveFields(sanitized);

    return sanitized;
  }

  /**
   * Recursively redact PII from object
   */
  private recursiveRedact(obj: any): void {
    if (typeof obj === 'string') {
      return;
    }

    for (const key in obj) {
      if (typeof obj[key] === 'string') {
        obj[key] = this.redactPII(obj[key]);
      } else if (typeof obj[key] === 'object' && obj[key] !== null) {
        this.recursiveRedact(obj[key]);
      }
    }
  }

  /**
   * Remove sensitive fields from object
   */
  private removeSensitiveFields(obj: any): void {
    const sensitiveFields = [
      'password',
      'token',
      'secret',
      'apiKey',
      'privateKey',
      'credentials',
      'authorization'
    ];

    for (const field of sensitiveFields) {
      if (field in obj) {
        delete obj[field];
      }

      // Check for variations
      const lowerField = field.toLowerCase();
      for (const key in obj) {
        if (key.toLowerCase().includes(lowerField)) {
          delete obj[key];
        }
      }
    }
  }

  /**
   * Hash user ID for anonymization
   */
  private hashUserId(userId: string): string {
    // Simple hash for demo - use proper crypto in production
    let hash = 0;
    for (let i = 0; i < userId.length; i++) {
      const char = userId.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash;
    }
    return `anon_${Math.abs(hash).toString(36)}`;
  }

  /**
   * Update privacy settings
   */
  public updateSettings(updates: Partial<PrivacySettings>): void {
    this.settings = {
      ...this.settings,
      ...updates
    };

    // Re-initialize patterns if custom patterns changed
    if (updates.redactPatterns) {
      this.piiPatterns = this.initializePIIPatterns();
    }
  }

  /**
   * Get current privacy settings
   */
  public getSettings(): Readonly<PrivacySettings> {
    return { ...this.settings };
  }

  /**
   * Check if telemetry is allowed
   */
  public isTelemetryAllowed(): boolean {
    return this.settings.telemetry.enabled && 
           this.settings.telemetry.level !== 'none';
  }

  /**
   * Get data retention policy
   */
  public getDataRetentionPolicy(): { enabled: boolean; days: number } {
    return { ...this.settings.dataRetention };
  }

  /**
   * Check if cache should be encrypted
   */
  public shouldEncryptCache(): boolean {
    return this.settings.encryptCache || 
           this.settings.mode === PrivacyMode.PRIVACY_ENHANCED;
  }

  /**
   * Export privacy configuration for audit
   */
  public exportConfiguration(): {
    mode: string;
    settings: PrivacySettings;
    piiTypesDetected: string[];
    timestamp: string;
  } {
    return {
      mode: this.settings.mode,
      settings: { ...this.settings },
      piiTypesDetected: Array.from(this.piiPatterns.keys()),
      timestamp: new Date().toISOString()
    };
  }

  /**
   * Validate privacy compliance
   */
  public validateCompliance(standards: string[] = ['GDPR', 'CCPA']): {
    compliant: boolean;
    issues: string[];
  } {
    const issues: string[] = [];

    // Check GDPR compliance
    if (standards.includes('GDPR')) {
      if (!this.settings.redactPII) {
        issues.push('PII redaction is disabled');
      }
      if (!this.settings.dataRetention.enabled) {
        issues.push('Data retention policy is not configured');
      }
      if (this.settings.telemetry.level === 'full' && !this.settings.anonymizeUserId) {
        issues.push('Full telemetry without user anonymization');
      }
    }

    // Check CCPA compliance
    if (standards.includes('CCPA')) {
      if (!this.settings.allowThirdPartyAI && this.settings.mode === PrivacyMode.STANDARD) {
        issues.push('Third-party AI usage without explicit consent');
      }
    }

    return {
      compliant: issues.length === 0,
      issues
    };
  }
}
