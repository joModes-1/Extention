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
export class RetryManager {
  private defaultConfig: RetryConfig = {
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
      '504'  // Gateway Timeout
    ],
    fallbackEnabled: true
  };

  private metrics: {
    totalCalls: number;
    successfulCalls: number;
    failedCalls: number;
    retryCount: number;
    fallbackCount: number;
    averageAttempts: number;
    averageLatency: number;
  } = {
    totalCalls: 0,
    successfulCalls: 0,
    failedCalls: 0,
    retryCount: 0,
    fallbackCount: 0,
    averageAttempts: 0,
    averageLatency: 0
  };

  constructor(config?: Partial<RetryConfig>) {
    this.defaultConfig = { ...this.defaultConfig, ...config };
  }

  /**
   * Execute function with retry logic
   */
  public async executeWithRetry<T>(
    fn: () => Promise<T>,
    config?: Partial<RetryConfig>
  ): Promise<RetryResult<T>> {
    const retryConfig = { ...this.defaultConfig, ...config };
    const startTime = Date.now();
    let lastError: Error | undefined;
    let attempts = 0;

    this.metrics.totalCalls++;

    while (attempts < retryConfig.maxAttempts) {
      attempts++;

      try {
        // Execute with timeout
        const result = await this.executeWithTimeout(
          fn,
          retryConfig.timeout || 60000
        );

        // Success
        this.updateMetrics(true, attempts, Date.now() - startTime);
        
        return {
          success: true,
          data: result,
          attempts,
          totalDuration: Date.now() - startTime,
          fallbackUsed: false
        };
      } catch (error: any) {
        lastError = error;
        
        // Check if error is retryable
        if (!this.isRetryableError(error, retryConfig)) {
          break;
        }

        // Calculate delay before next attempt
        if (attempts < retryConfig.maxAttempts) {
          const delay = this.calculateDelay(
            attempts,
            retryConfig.initialDelay,
            retryConfig.maxDelay,
            retryConfig.backoffMultiplier,
            retryConfig.jitter
          );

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
  public async executeWithFallback<T>(
    primaryFn: () => Promise<T>,
    fallbackProviders: FallbackProvider<T>[],
    config?: Partial<RetryConfig>
  ): Promise<RetryResult<T>> {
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
        const result = await this.executeWithTimeout(
          fallback.execute,
          retryConfig.timeout || 60000
        );

        this.metrics.fallbackCount++;

        return {
          success: true,
          data: result,
          attempts: primaryResult.attempts + 1,
          totalDuration: Date.now() + primaryResult.totalDuration,
          fallbackUsed: true
        };
      } catch (error) {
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
  public async executeParallelWithRetry<T>(
    functions: Array<() => Promise<T>>,
    config?: Partial<RetryConfig>
  ): Promise<Array<RetryResult<T>>> {
    const promises = functions.map(fn => this.executeWithRetry(fn, config));
    return Promise.all(promises);
  }

  /**
   * Execute with circuit breaker pattern
   */
  public createCircuitBreaker<T>(
    fn: () => Promise<T>,
    options: {
      threshold: number;
      timeout: number;
      resetTimeout: number;
    }
  ): () => Promise<T> {
    let failures = 0;
    let lastFailTime = 0;
    let state: 'closed' | 'open' | 'half-open' = 'closed';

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
      } catch (error) {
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
  private calculateDelay(
    attempt: number,
    initialDelay: number,
    maxDelay: number,
    multiplier: number,
    jitter: boolean
  ): number {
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
  private async executeWithTimeout<T>(
    fn: () => Promise<T>,
    timeout: number
  ): Promise<T> {
    return Promise.race([
      fn(),
      new Promise<T>((_, reject) => {
        setTimeout(() => reject(new Error('TimeoutError')), timeout);
      })
    ]);
  }

  /**
   * Check if error is retryable
   */
  private isRetryableError(error: Error, config: RetryConfig): boolean {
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
      const errorCode = (error as any).code;
      return (config.retryableErrors || []).includes(errorCode);
    }

    // Check for HTTP status codes
    if ('status' in error || 'statusCode' in error) {
      const status = (error as any).status || (error as any).statusCode;
      return (config.retryableErrors || []).includes(status.toString());
    }

    return false;
  }

  /**
   * Sleep helper
   */
  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Update metrics
   */
  private updateMetrics(success: boolean, attempts: number, duration: number): void {
    if (success) {
      this.metrics.successfulCalls++;
    } else {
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
  public getMetrics(): typeof this.metrics {
    return { ...this.metrics };
  }

  /**
   * Reset metrics
   */
  public resetMetrics(): void {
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
  public retryDecorator(config?: Partial<RetryConfig>) {
    return (target: any, propertyKey: string, descriptor: PropertyDescriptor) => {
      const originalMethod = descriptor.value;
      
      descriptor.value = async function(...args: any[]) {
        const manager = new RetryManager(config);
        const result = await manager.executeWithRetry(
          () => originalMethod.apply(this, args),
          config
        );
        
        if (!result.success) {
          throw result.error;
        }
        
        return result.data;
      };
      
      return descriptor;
    };
  }
}

/**
 * Bulkhead pattern for resource isolation
 */
export class Bulkhead {
  private semaphore: number;
  private queue: Array<() => void> = [];

  constructor(private maxConcurrent: number) {
    this.semaphore = maxConcurrent;
  }

  public async execute<T>(fn: () => Promise<T>): Promise<T> {
    // Wait for available slot
    await this.acquire();

    try {
      return await fn();
    } finally {
      this.release();
    }
  }

  private async acquire(): Promise<void> {
    if (this.semaphore > 0) {
      this.semaphore--;
      return;
    }

    // Wait in queue
    return new Promise(resolve => {
      this.queue.push(resolve);
    });
  }

  private release(): void {
    const next = this.queue.shift();
    
    if (next) {
      next();
    } else {
      this.semaphore++;
    }
  }

  public getQueueLength(): number {
    return this.queue.length;
  }

  public getAvailableSlots(): number {
    return this.semaphore;
  }
}
