export interface RedactionOptions {
    redactEmails?: boolean;
    redactPhones?: boolean;
    redactNames?: boolean;
    customPatterns?: RegExp[];
    replacement?: string;
}
export declare function redactSensitiveData(content: string, options?: RedactionOptions): {
    content: string;
    redactionCount: number;
    redactedTypes: string[];
};
export declare function detectSensitiveContent(content: string): boolean;
export declare function truncateLargeData(content: string, maxLength?: number, preserveContext?: number): string;
//# sourceMappingURL=redaction.d.ts.map