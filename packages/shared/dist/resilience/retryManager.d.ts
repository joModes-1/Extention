export interface RetryConfig {
    maxAttempts: number;
    initialDelay: number;
    maxDelay: number;
    backoffMultiplier: number;
    jitter: boolean;
    timeout?: number;
    retryableErrors?: string[];
    fallbackEnabled: boolean;
}
export interface RetryResult<T> {
    success: boolean;
    data?: T;
    error?: Error;
    attempts: number;
    totalDuration: number;
    fallbackUsed: boolean;
}
export interface FallbackProvider<T> {
    name: string;
    execute: () => Promise<T>;
    priority: number;
}
/**
 * Retry and Fallback Manager for resilient AI calls
 */
export declare class RetryManager {
    private defaultConfig;
    private metrics;
    constructor(config?: Partial<RetryConfig>);
    /**
     * Execute function with retry logic
     */
    executeWithRetry<T>(fn: () => Promise<T>, config?: Partial<RetryConfig>): Promise<RetryResult<T>>;
    /**
     * Execute with retry and fallback providers
     */
    executeWithFallback<T>(primaryFn: () => Promise<T>, fallbackProviders: FallbackProvider<T>[], config?: Partial<RetryConfig>): Promise<RetryResult<T>>;
    /**
     * Execute multiple functions in parallel with retry
     */
    executeParallelWithRetry<T>(functions: Array<() => Promise<T>>, config?: Partial<RetryConfig>): Promise<Array<RetryResult<T>>>;
    /**
     * Execute with circuit breaker pattern
     */
    createCircuitBreaker<T>(fn: () => Promise<T>, options: {
        threshold: number;
        timeout: number;
        resetTimeout: number;
    }): () => Promise<T>;
    /**
     * Calculate exponential backoff delay
     */
    private calculateDelay;
    /**
     * Execute function with timeout
     */
    private executeWithTimeout;
    /**
     * Check if error is retryable
     */
    private isRetryableError;
    /**
     * Sleep helper
     */
    private sleep;
    /**
     * Update metrics
     */
    private updateMetrics;
    /**
     * Get metrics
     */
    getMetrics(): typeof this.metrics;
    /**
     * Reset metrics
     */
    resetMetrics(): void;
    /**
     * Create retry decorator for methods
     */
    retryDecorator(config?: Partial<RetryConfig>): (target: any, propertyKey: string, descriptor: PropertyDescriptor) => PropertyDescriptor;
}
/**
 * Bulkhead pattern for resource isolation
 */
export declare class Bulkhead {
    private maxConcurrent;
    private semaphore;
    private queue;
    constructor(maxConcurrent: number);
    execute<T>(fn: () => Promise<T>): Promise<T>;
    private acquire;
    private release;
    getQueueLength(): number;
    getAvailableSlots(): number;
}
//# sourceMappingURL=retryManager.d.ts.map