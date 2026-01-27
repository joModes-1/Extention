import { Issue } from '@ai-validator/shared/types';
import { EventEmitter } from 'events';
interface Fix {
    file: string;
    issue: Issue;
    originalContent?: string;
    fixedContent?: string;
    applied: boolean;
    timestamp: number;
    confidence: number;
}
/**
 * Auto-Fix Engine
 * Takes validation issues and automatically applies fixes to code
 */
export declare class AutoFixEngine extends EventEmitter {
    private fixQueue;
    private fixHistory;
    private activeFiles;
    private isProcessing;
    private mode;
    private config;
    constructor();
    setMode(mode: 'manual' | 'auto'): void;
    queueFixes(file: string, issues: Issue[], priority?: number, source?: string): void;
    private processQueue;
    private applyFixes;
    private applyFix;
    private cleanupReplacement;
    private looksLikeCompleteRewrite;
    private extractRelevantFix;
    private applySmartFix;
    private extractText;
    private detectDuplication;
    private fixDuplication;
    private validateCodeStructure;
    private groupIssuesByLine;
    private selectBestFix;
    private recordFix;
    rollback(file: string, steps?: number): Promise<boolean>;
    getHistory(file?: string): Fix[];
    clearQueue(): void;
    getQueueStatus(): {
        pending: number;
        processing: number;
        mode: string;
    };
    getStatistics(): any;
    private readFile;
    private writeFile;
}
export {};
//# sourceMappingURL=autoFixEngine.d.ts.map