import { ValidationResult, ValidatorType, UserPlan } from '@ai-validator/shared/types';
import { FileWatcherService } from '../services/fileWatcher';
import { NormalizationService, AIReasoningService } from '../reasoner';
import { EventEmitter } from 'events';
export interface OrchestrationOptions {
    content: string;
    fileName?: string;
    fileType?: string;
    language?: string;
    validatorType?: ValidatorType;
    userId: string;
    userPlan: UserPlan;
    mode: 'sync' | 'async';
    preferences?: any;
    skipCache?: boolean;
    validationScope?: 'full_file' | 'selection';
    scope?: 'full' | 'selection';
    selectionRanges?: Array<{
        start: number;
        end: number;
    }>;
    selectionLineRange?: {
        startLine: number;
        endLine: number;
    };
    source?: 'manual' | 'auto' | 'ai-generated' | 'human';
    aiTool?: 'windsurf' | 'cursor' | 'copilot' | 'other';
    sequential?: boolean;
    chunkedMode?: boolean;
    multiFileMode?: boolean;
    fileList?: Array<{
        path: string;
        name: string;
        content?: string;
    }>;
}
export interface ValidationOrchestrator extends EventEmitter {
    fileWatcher?: FileWatcherService;
    normalizationService: NormalizationService;
    aiReasoningService: AIReasoningService;
    isAutoMode: boolean;
}
declare class EnhancedOrchestrator extends EventEmitter implements ValidationOrchestrator {
    fileWatcher?: FileWatcherService;
    normalizationService: NormalizationService;
    aiReasoningService: AIReasoningService;
    isAutoMode: boolean;
    private rateLimits;
    private requestCounts;
    private lastRateLimitCleanupMinute;
    private pendingValidations;
    private validationChains;
    private validationChainSeq;
    private readonly VALIDATION_DEBOUNCE_MS;
    constructor();
    initializeAutoMode(watchPaths: string[]): Promise<void>;
    disableAutoMode(): Promise<void>;
    private debouncedAutoValidation;
    private handleAutoValidation;
    private detectLanguage;
    private setupEventHandlers;
    checkRateLimit(userPlan: UserPlan | 'byok'): boolean;
    private lastRateLimitCleanupTime;
    private readonly RATE_LIMIT_CLEANUP_INTERVAL_MS;
    private _cleanupRateLimitIfNeeded;
    getStats(): any;
}
export declare const enhancedOrchestrator: EnhancedOrchestrator;
export { enhancedOrchestrator as validationOrchestrator };
export declare function orchestrateValidation(options: OrchestrationOptions): Promise<ValidationResult>;
//# sourceMappingURL=index.d.ts.map