import { EventEmitter } from 'events';
import { Issue } from '@ai-validator/shared/types';
interface AIFixConfig {
    apiKey?: string;
    model?: string;
    maxTokens?: number;
    temperature?: number;
    provider?: 'openai' | 'anthropic' | 'groq';
    apiUrl?: string;
    costLimit?: number;
}
interface AIFixRequest {
    file: string;
    content: string;
    issues: Issue[];
    language?: string;
}
interface AIFixResult {
    success: boolean;
    file: string;
    fixedContent?: string;
    issuesFixed?: number;
    error?: string;
    cost?: number;
    model?: string;
}
export declare class AIFixEngine extends EventEmitter {
    private config;
    private totalCost;
    private totalTokensEstimated;
    private fixHistory;
    private isProcessing;
    private mode;
    private pendingFixes;
    constructor(config?: AIFixConfig);
    setMode(mode: 'manual' | 'auto'): void;
    private getDefaultModel;
    private getDefaultApiUrl;
    private estimateCost;
    applyAIFixes(request: AIFixRequest): Promise<AIFixResult>;
    private buildFixPrompt;
    private callAIAPI;
    private parseAIFixes;
    private validateFixes;
    private isInsideObject;
    private applyLineFixes;
    private cleanAIResponse;
    private validateFixedContent;
    private addToHistory;
    getStatistics(): any;
    getHistory(file?: string): AIFixResult[];
    clearHistory(): void;
    queueFixes(file: string, issues: Issue[], priority?: number, source?: string, content?: string): void;
    getQueueStatus(): any;
    clearQueue(): void;
    private processFile;
}
export {};
//# sourceMappingURL=autostart.d.ts.map