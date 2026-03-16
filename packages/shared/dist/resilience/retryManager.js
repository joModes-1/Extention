"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Bulkhead = exports.RetryManager = void 0;
/**
 * Retry and Fallback Manager for resilient AI calls
 */
class RetryManager {
    defaultConfig = {
        maxAttempts: 3,
        initialDelay: 1000,
        maxDelay: 30000,
        backoffMultiplier: 2,
        jitter: true,
        timeout: 60000,
        retryableErrors: [
            'ECONNREFUSED',
            'ETIMEDOUT',
            'ENOTFOUND',
            'NetworkError',
            'TimeoutError',
            '429', // Rate limit
            '502', // Bad Gateway
            '503', // Service Unavailable
            '504' // Gateway Timeout
        ],
        fallbackEnabled: true
    };
    metrics = {
        totalCalls: 0,
        successfulCalls: 0,
        failedCalls: 0,
        retryCount: 0,
        fallbackCount: 0,
        averageAttempts: 0,
        averageLatency: 0
    };
    constructor(config) {
        this.defaultConfig = { ...this.defaultConfig, ...config };
    }
    /**
     * Execute function with retry logic
     */
    async executeWithRetry(fn, config) {
        const retryConfig = { ...this.defaultConfig, ...config };
        const startTime = Date.now();
        let lastError;
        let attempts = 0;
        this.metrics.totalCalls++;
        while (attempts < retryConfig.maxAttempts) {
            attempts++;
            try {
                // Execute with timeout
                const result = await this.executeWithTimeout(fn, retryConfig.timeout || 60000);
                // Success
                this.updateMetrics(true, attempts, Date.now() - startTime);
                return {
                    success: true,
                    data: result,
                    attempts,
                    totalDuration: Date.now() - startTime,
                    fallbackUsed: false
                };
            }
            catch (error) {
                lastError = error;
                // Check if error is retryable
                if (!this.isRetryableError(error, retryConfig)) {
                    break;
                }
                // Calculate delay before next attempt
                if (attempts < retryConfig.maxAttempts) {
                    const delay = this.calculateDelay(attempts, retryConfig.initialDelay, retryConfig.maxDelay, retryConfig.backoffMultiplier, retryConfig.jitter);
                    this.metrics.retryCount++;
                    await this.sleep(delay);
                }
            }
        }
        // All attempts failed
        this.updateMetrics(false, attempts, Date.now() - startTime);
        return {
            success: false,
            error: lastError,
            attempts,
            totalDuration: Date.now() - startTime,
            fallbackUsed: false
        };
    }
    /**
     * Execute with retry and fallback providers
     */
    async executeWithFallback(primaryFn, fallbackProviders, config) {
        const retryConfig = { ...this.defaultConfig, ...config };
        // Try primary function with retry
        const primaryResult = await this.executeWithRetry(primaryFn, retryConfig);
        if (primaryResult.success) {
            return primaryResult;
        }
        // Primary failed, try fallbacks
        if (!retryConfig.fallbackEnabled || fallbackProviders.length === 0) {
            return primaryResult;
        }
        // Sort fallbacks by priority
        const sortedFallbacks = [...fallbackProviders].sort((a, b) => a.priority - b.priority);
        for (const fallback of sortedFallbacks) {
            try {
                const result = await this.executeWithTimeout(fallback.execute, retryConfig.timeout || 60000);
                this.metrics.fallbackCount++;
                return {
                    success: true,
                    data: result,
                    attempts: primaryResult.attempts + 1,
                    totalDuration: Date.now() + primaryResult.totalDuration,
                    fallbackUsed: true
                };
            }
            catch (error) {
                // Continue to next fallback
                continue;
            }
        }
        // All fallbacks failed
        return {
            ...primaryResult,
            fallbackUsed: true
        };
    }
    /**
     * Execute multiple functions in parallel with retry
     */
    async executeParallelWithRetry(functions, config) {
        const promises = functions.map(fn => this.executeWithRetry(fn, config));
        return Promise.all(promises);
    }
    /**
     * Execute with circuit breaker pattern
     */
    createCircuitBreaker(fn, options) {
        let failures = 0;
        let lastFailTime = 0;
        let state = 'closed';
        return async () => {
            // Check if circuit should be reset
            if (state === 'open' && Date.now() - lastFailTime > options.resetTimeout) {
                state = 'half-open';
            }
            // If circuit is open, fail fast
            if (state === 'open') {
                throw new Error('Circuit breaker is open');
            }
            try {
                const result = await this.executeWithTimeout(fn, options.timeout);
                // Success - reset failure count
                if (state === 'half-open') {
                    state = 'closed';
                }
                failures = 0;
                return result;
            }
            catch (error) {
                failures++;
                lastFailTime = Date.now();
                if (failures >= options.threshold) {
                    state = 'open';
                }
                throw error;
            }
        };
    }
    /**
     * Calculate exponential backoff delay
     */
    calculateDelay(attempt, initialDelay, maxDelay, multiplier, jitter) {
        let delay = Math.min(initialDelay * Math.pow(multiplier, attempt - 1), maxDelay);
        if (jitter) {
            // Add random jitter (±25%)
            const jitterAmount = delay * 0.25;
            delay = delay - jitterAmount + (Math.random() * jitterAmount * 2);
        }
        return Math.floor(delay);
    }
    /**
     * Execute function with timeout
     */
    async executeWithTimeout(fn, timeout) {
        return Promise.race([
            fn(),
            new Promise((_, reject) => {
                setTimeout(() => reject(new Error('TimeoutError')), timeout);
            })
        ]);
    }
    /**
     * Check if error is retryable
     */
    isRetryableError(error, config) {
        const errorMessage = error.message || '';
        const errorName = error.name || '';
        // Check against retryable error patterns
        for (const pattern of config.retryableErrors || []) {
            if (errorMessage.includes(pattern) || errorName.includes(pattern)) {
                return true;
            }
        }
        // Check for specific error codes
        if ('code' in error) {
            const errorCode = error.code;
            return (config.retryableErrors || []).includes(errorCode);
        }
        // Check for HTTP status codes
        if ('status' in error || 'statusCode' in error) {
            const status = error.status || error.statusCode;
            return (config.retryableErrors || []).includes(status.toString());
        }
        return false;
    }
    /**
     * Sleep helper
     */
    sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
    /**
     * Update metrics
     */
    updateMetrics(success, attempts, duration) {
        if (success) {
            this.metrics.successfulCalls++;
        }
        else {
            this.metrics.failedCalls++;
        }
        // Update rolling averages
        const totalCalls = this.metrics.successfulCalls + this.metrics.failedCalls;
        this.metrics.averageAttempts =
            (this.metrics.averageAttempts * (totalCalls - 1) + attempts) / totalCalls;
        this.metrics.averageLatency =
            (this.metrics.averageLatency * (totalCalls - 1) + duration) / totalCalls;
    }
    /**
     * Get metrics
     */
    getMetrics() {
        return { ...this.metrics };
    }
    /**
     * Reset metrics
     */
    resetMetrics() {
        this.metrics = {
            totalCalls: 0,
            successfulCalls: 0,
            failedCalls: 0,
            retryCount: 0,
            fallbackCount: 0,
            averageAttempts: 0,
            averageLatency: 0
        };
    }
    /**
     * Create retry decorator for methods
     */
    retryDecorator(config) {
        return (target, propertyKey, descriptor) => {
            const originalMethod = descriptor.value;
            descriptor.value = async function (...args) {
                const manager = new RetryManager(config);
                const result = await manager.executeWithRetry(() => originalMethod.apply(this, args), config);
                if (!result.success) {
                    throw result.error;
                }
                return result.data;
            };
            return descriptor;
        };
    }
}
exports.RetryManager = RetryManager;
/**
 * Bulkhead pattern for resource isolation
 */
class Bulkhead {
    maxConcurrent;
    semaphore;
    queue = [];
    constructor(maxConcurrent) {
        this.maxConcurrent = maxConcurrent;
        this.semaphore = maxConcurrent;
    }
    async execute(fn) {
        // Wait for available slot
        await this.acquire();
        try {
            return await fn();
        }
        finally {
            this.release();
        }
    }
    async acquire() {
        if (this.semaphore > 0) {
            this.semaphore--;
            return;
        }
        // Wait in queue
        return new Promise(resolve => {
            this.queue.push(resolve);
        });
    }
    release() {
        const next = this.queue.shift();
        if (next) {
            next();
        }
        else {
            this.semaphore++;
        }
    }
    getQueueLength() {
        return this.queue.length;
    }
    getAvailableSlots() {
        return this.semaphore;
    }
}
exports.Bulkhead = Bulkhead;
//# sourceMappingURL=retryManager.js.map