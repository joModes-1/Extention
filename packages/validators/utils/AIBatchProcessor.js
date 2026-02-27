/**
 * Shared AI Batch Processing Utility
 * Handles concurrent batch processing with rate limiting and timeouts
 * All AI validators can use this to process slices in batches
 */

class AIBatchProcessor {
  constructor(options = {}) {
    // Default configuration
    this.config = {
      slicesPerBatch: options.slicesPerBatch || 3,
      maxConcurrent: options.maxConcurrent || 3,
      apiTimeoutMs: options.apiTimeoutMs || 30000,
      maxRetryAttempts: options.maxRetryAttempts || 3,
      maxRetryWaitSeconds: options.maxRetryWaitSeconds || 5,
      enabled: options.enabled !== false // Default: enabled
    };
  }

  /**
   * Run tasks with limited concurrency
   * @param {Array<Function>} tasks - Array of task functions to execute
   * @param {number} maxConcurrency - Maximum concurrent tasks
   * @returns {Array} Results from all tasks
   */
  async runWithConcurrencyLimit(tasks, maxConcurrency = 3) {
    const results = [];
    let index = 0;

    const runNext = async () => {
      if (index >= tasks.length) return;
      const currentIndex = index++;
      const task = tasks[currentIndex];
      results[currentIndex] = await task();
      await runNext();
    };

    // Start initial batch of concurrent workers
    const workers = [];
    for (let i = 0; i < Math.min(maxConcurrency, tasks.length); i++) {
      workers.push(runNext());
    }

    await Promise.all(workers);
    return results;
  }

  /**
   * Wrap a promise with a timeout
   * @param {Promise} promise - Promise to wrap
   * @param {number} ms - Timeout in milliseconds
   * @param {string} label - Label for error message
   * @returns {Promise} Promise that rejects if timeout is reached
   */
  async withTimeout(promise, ms = 30000, label = 'API call') {
    return Promise.race([
      promise,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
      )
    ]);
  }

  /**
   * Split slices into batches
   * @param {Array} slices - Array of slices to batch
   * @param {number} slicesPerBatch - Number of slices per batch
   * @returns {Array<Array>} Array of batches (each batch is array of slices)
   */
  createBatches(slices, slicesPerBatch = 3) {
    const batches = [];
    for (let i = 0; i < slices.length; i += slicesPerBatch) {
      batches.push(slices.slice(i, i + slicesPerBatch));
    }
    return batches;
  }

  /**
   * Process a single batch
   * @param {Object} options - Processing options
   * @param {Array} options.batchSlices - Slices in this batch
   * @param {number} options.batchIndex - Batch index for logging
   * @param {Function} options.processFn - Function to process batch (async)
   * @returns {Object} Batch result with issues, tokens, timing
   */
  async processBatch({ batchSlices, batchIndex, processFn }) {
    const batchStartTime = Date.now();

    try {
      // Process the batch with timeout
      const result = await this.withTimeout(
        processFn(batchSlices, batchIndex),
        this.config.apiTimeoutMs,
        `Batch ${batchIndex + 1} API call`
      );

      const batchDuration = Date.now() - batchStartTime;

      return {
        success: true,
        batchIndex,
        issues: result.issues || [],
        tokensUsed: result.tokensUsed || 0,
        enhancedCode: result.enhancedCode || null,
        duration: batchDuration,
        error: null
      };
    } catch (err) {
      const batchDuration = Date.now() - batchStartTime;

      return {
        success: false,
        batchIndex,
        issues: [],
        tokensUsed: 0,
        enhancedCode: null,
        duration: batchDuration,
        error: err.message
      };
    }
  }

  /**
   * Main entry point: Process all slices in batches
   * @param {Object} options - Processing options
   * @param {Array} options.slices - All slices to process
   * @param {Function} options.processBatchFn - Function to process each batch
   * @param {string} options.validatorName - Name for logging
   * @returns {Object} Combined results from all batches
   */
  async processAllSlices({ slices, processBatchFn, validatorName = 'AI Validator' }) {
    if (!this.config.enabled) {
      // Batching disabled - process all at once
      console.log(`[${validatorName}] Batching disabled, processing all ${slices.length} slices at once`);
      return processBatchFn(slices, 0);
    }

    // Create batches
    const batches = this.createBatches(slices, this.config.slicesPerBatch);
    console.log(`[${validatorName}] Processing ${slices.length} slices in ${batches.length} batches (${this.config.slicesPerBatch} per batch) with max ${this.config.maxConcurrent} concurrent`);

    // Process batches with concurrency limit
    const batchResults = await this.runWithConcurrencyLimit(
      batches.map((batchSlices, batchIndex) => () =>
        this.processBatch({
          batchSlices,
          batchIndex,
          processFn: processBatchFn
        })
      ),
      this.config.maxConcurrent
    );

    // Merge results
    const allIssues = [];
    let totalTokens = 0;
    let totalDuration = 0;
    let enhancedCode = null;
    let errorCount = 0;

    for (const result of batchResults) {
      if (result.success) {
        allIssues.push(...result.issues);
        totalTokens += result.tokensUsed;
        if (result.enhancedCode && !enhancedCode) {
          enhancedCode = result.enhancedCode;
        }
        console.log(`[${validatorName}] Batch ${result.batchIndex + 1}: ${result.issues.length} issues, ${result.tokensUsed} tokens, ${result.duration}ms`);
      } else {
        errorCount++;
        console.error(`[${validatorName}] Batch ${result.batchIndex + 1} error after ${result.duration}ms:`, result.error);
      }
      totalDuration += result.duration;
    }

    return {
      issues: allIssues,
      tokensUsed: totalTokens,
      totalDuration,
      batchCount: batches.length,
      errorCount,
      enhancedCode
    };
  }

  /**
   * Handle rate limit with capped wait time
   * @param {Error} err - Error object
   * @param {number} maxWaitSeconds - Maximum wait time
   * @returns {number} Wait time in seconds (capped)
   */
  getRateLimitWaitTime(err, maxWaitSeconds = 5) {
    const rawRetryAfter = err?.headers?.['retry-after'] ?? err?.response?.headers?.['retry-after'] ?? 1;
    return Math.min(Number(rawRetryAfter), maxWaitSeconds);
  }

  /**
   * Check if error is a rate limit error
   * @param {Error} err - Error to check
   * @returns {boolean} True if rate limited
   */
  isRateLimit(err) {
    const status = err?.status ?? err?.response?.status;
    const code = err?.code ?? err?.error?.code;
    const msg = String(err?.message ?? '').toLowerCase();
    return (
      status === 429 ||
      code === 429 ||
      code === 'rate_limit_exceeded' ||
      msg.includes('rate limit') ||
      msg.includes('rate_limit') ||
      msg.includes('429')
    );
  }

  /**
   * Check if error is 413 (payload too large)
   * @param {Error} err - Error to check
   * @returns {boolean} True if 413
   */
  is413(err) {
    const status = err?.status ?? err?.response?.status;
    const code = err?.code ?? err?.error?.code;
    const msg = String(err?.message ?? '');
    return status === 413 || code === 413 || msg.includes('413') || msg.toLowerCase().includes('request too large');
  }

  /**
   * Delay helper
   * @param {number} ms - Milliseconds to delay
   * @returns {Promise} Resolves after delay
   */
  async delay(ms) {
    if (!ms || ms <= 0) return;
    await new Promise(resolve => setTimeout(resolve, ms));
  }
}

module.exports = AIBatchProcessor;
