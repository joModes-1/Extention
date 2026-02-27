export interface LLMProvider {
  id: string;
  name: string;
  endpoint: string;
  apiKey?: string;
  model: string;
  weight: number;
  timeout?: number;
  maxRetries?: number;
  privacyCompliant?: boolean;
}

export interface LLMResponse {
  providerId: string;
  issues: ValidationIssue[];
  confidence: number;
  responseTime: number;
  error?: string;
}

export interface ValidationIssue {
  line: number;
  column?: number;
  severity: 'error' | 'warning' | 'info';
  message: string;
  suggestion?: string;
  rule?: string;
}

export interface EnsembleConfig {
  providers: LLMProvider[];
  consensusThreshold?: number;
  timeoutMs?: number;
  privacyMode?: boolean;
  conflictResolution?: 'weighted' | 'majority' | 'unanimous';
}

export interface EnsembleResult {
  issues: ValidationIssue[];
  confidence: number;
  providerResponses: LLMResponse[];
  conflicts?: ConflictReport[];
}

export interface ConflictReport {
  issue: ValidationIssue;
  providers: string[];
  resolutionMethod: string;
}

/**
 * Multi-LLM Ensemble Validator
 * Runs multiple AI models in parallel and aggregates results
 */
export class MultiLLMEnsemble {
  private config: EnsembleConfig;
  private activeProviders: LLMProvider[];

  constructor(config: EnsembleConfig) {
    this.config = {
      consensusThreshold: 0.6,
      timeoutMs: 0,
      privacyMode: false,
      conflictResolution: 'weighted',
      ...config
    };
    
    // Filter providers based on privacy settings
    this.activeProviders = this.filterProvidersByPrivacy(config.providers);
  }

  /**
   * Filter providers based on privacy mode
   */
  private filterProvidersByPrivacy(providers: LLMProvider[]): LLMProvider[] {
    if (!this.config.privacyMode) {
      return providers;
    }

    return providers.filter(p => p.privacyCompliant === true);
  }

  /**
   * Run validation across all LLM providers in parallel
   */
  public async validate(content: string, context?: any): Promise<EnsembleResult> {
    if (this.activeProviders.length === 0) {
      throw new Error('No active providers available for validation');
    }

    // Run all providers in parallel with timeout
    const responses = await this.runProvidersInParallel(content, context);

    // Filter out failed responses
    const successfulResponses = responses.filter(r => !r.error);

    if (successfulResponses.length === 0) {
      throw new Error('All providers failed to respond');
    }

    // Aggregate and resolve conflicts
    const aggregated = this.aggregateResponses(successfulResponses);

    return aggregated;
  }

  /**
   * Run all providers in parallel with individual timeouts
   */
  private async runProvidersInParallel(
    content: string,
    context?: any
  ): Promise<LLMResponse[]> {
    const promises = this.activeProviders.map(provider =>
      this.runSingleProvider(provider, content, context)
    );

    // Use Promise.allSettled to handle individual failures
    const results = await Promise.allSettled(promises);

    return results.map((result, index) => {
      const provider = this.activeProviders[index];
      
      if (result.status === 'fulfilled') {
        return result.value;
      } else {
        return {
          providerId: provider.id,
          issues: [],
          confidence: 0,
          responseTime: 0,
          error: result.reason?.message || 'Provider failed'
        };
      }
    });
  }

  /**
   * Run a single LLM provider with timeout and retry logic
   */
  private async runSingleProvider(
    provider: LLMProvider,
    content: string,
    context?: any
  ): Promise<LLMResponse> {
    const startTime = Date.now();
    const timeout = provider.timeout ?? this.config.timeoutMs ?? 30000;
    const maxRetries = provider.maxRetries ?? 2;

    let lastError: Error | undefined;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const response = await this.callProviderAPI(
          provider,
          content,
          context,
          timeout
        );

        return {
          providerId: provider.id,
          issues: response.issues,
          confidence: response.confidence || this.calculateConfidence(response.issues),
          responseTime: Date.now() - startTime
        };
      } catch (error) {
        lastError = error as Error;
        
        if (attempt < maxRetries) {
          // Exponential backoff
          await this.sleep(Math.pow(2, attempt) * 1000);
        }
      }
    }

    throw lastError || new Error(`Provider ${provider.id} failed after ${maxRetries} retries`);
  }

  /**
   * Call the actual LLM provider API
   */
  private async callProviderAPI(
    provider: LLMProvider,
    content: string,
    context: any,
    timeout: number
  ): Promise<{ issues: ValidationIssue[]; confidence?: number }> {
    const timeoutsEnabled = timeout > 0;
    const controller = timeoutsEnabled ? new AbortController() : undefined;
    const timeoutId = timeoutsEnabled ? setTimeout(() => controller!.abort(), timeout) : undefined;

    if (timeoutsEnabled && context?.signal) {
      // If upstream cancels, cancel our internal controller too.
      try {
        if (context.signal.aborted) controller!.abort();
        else context.signal.addEventListener('abort', () => controller!.abort(), { once: true });
      } catch {
        // ignore
      }
    }

    try {
      const response = await fetch(provider.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(provider.apiKey && { 'Authorization': `Bearer ${provider.apiKey}` })
        },
        body: JSON.stringify({
          model: provider.model,
          content,
          context,
          task: 'code_validation'
        }),
        signal: (controller ? controller.signal : context?.signal)
      });

      if (timeoutId) clearTimeout(timeoutId);

      if (!response.ok) {
        throw new Error(`Provider ${provider.id} returned ${response.status}`);
      }

      const data = await response.json();
      return this.parseProviderResponse(provider.id, data);
    } catch (error: any) {
      if (timeoutId) clearTimeout(timeoutId);
      
      if (error.name === 'AbortError') {
        throw new Error(`Provider ${provider.id} timed out after ${timeout}ms`);
      }
      
      throw error;
    }
  }

  /**
   * Parse provider-specific response format
   */
  private parseProviderResponse(
    providerId: string,
    data: any
  ): { issues: ValidationIssue[]; confidence?: number } {
    // Handle different response formats from various providers
    // This is a simplified version - extend based on actual provider APIs
    
    if (data.issues) {
      return {
        issues: data.issues,
        confidence: data.confidence
      };
    }

    if (data.errors || data.warnings) {
      const issues: ValidationIssue[] = [];
      
      if (data.errors) {
        issues.push(...data.errors.map((e: any) => ({
          ...e,
          severity: 'error'
        })));
      }
      
      if (data.warnings) {
        issues.push(...data.warnings.map((w: any) => ({
          ...w,
          severity: 'warning'
        })));
      }
      
      return { issues };
    }

    // Default parsing
    return {
      issues: [],
      confidence: 0
    };
  }

  /**
   * Aggregate responses from multiple providers
   */
  private aggregateResponses(responses: LLMResponse[]): EnsembleResult {
    const allIssues = new Map<string, {
      issue: ValidationIssue;
      providers: Set<string>;
      weights: number[];
    }>();

    // Collect all issues with their providers
    for (const response of responses) {
      const provider = this.activeProviders.find(p => p.id === response.providerId);
      const weight = provider?.weight || 1;

      for (const issue of response.issues) {
        const key = this.getIssueKey(issue);
        
        if (!allIssues.has(key)) {
          allIssues.set(key, {
            issue,
            providers: new Set(),
            weights: []
          });
        }

        const entry = allIssues.get(key)!;
        entry.providers.add(response.providerId);
        entry.weights.push(weight);
      }
    }

    // Apply conflict resolution
    const resolvedIssues: ValidationIssue[] = [];
    const conflicts: ConflictReport[] = [];

    for (const [key, entry] of allIssues) {
      const resolution = this.resolveConflict(
        entry,
        responses.length,
        this.config.conflictResolution || 'weighted'
      );

      if (resolution.include) {
        resolvedIssues.push(entry.issue);
      }

      if (resolution.isConflict) {
        conflicts.push({
          issue: entry.issue,
          providers: Array.from(entry.providers),
          resolutionMethod: this.config.conflictResolution || 'weighted'
        });
      }
    }

    // Calculate overall confidence
    const overallConfidence = this.calculateOverallConfidence(responses);

    return {
      issues: resolvedIssues,
      confidence: overallConfidence,
      providerResponses: responses,
      conflicts: conflicts.length > 0 ? conflicts : undefined
    };
  }

  /**
   * Resolve conflicts between providers
   */
  private resolveConflict(
    entry: {
      issue: ValidationIssue;
      providers: Set<string>;
      weights: number[];
    },
    totalProviders: number,
    method: 'weighted' | 'majority' | 'unanimous'
  ): { include: boolean; isConflict: boolean } {
    const providerCount = entry.providers.size;
    const providerRatio = providerCount / totalProviders;

    switch (method) {
      case 'weighted': {
        const totalWeight = entry.weights.reduce((a, b) => a + b, 0);
        const maxPossibleWeight = this.activeProviders.reduce((a, p) => a + p.weight, 0);
        const weightRatio = totalWeight / maxPossibleWeight;
        
        return {
          include: weightRatio >= (this.config.consensusThreshold || 0.6),
          isConflict: weightRatio < 0.8 && weightRatio > 0.2
        };
      }

      case 'majority':
        return {
          include: providerRatio > 0.5,
          isConflict: providerRatio > 0.3 && providerRatio < 0.7
        };

      case 'unanimous':
        return {
          include: providerRatio === 1,
          isConflict: providerRatio < 1
        };

      default:
        return { include: true, isConflict: false };
    }
  }

  /**
   * Generate a unique key for issue comparison
   */
  private getIssueKey(issue: ValidationIssue): string {
    return `${issue.line}:${issue.column || 0}:${issue.severity}:${issue.rule || 'unknown'}`;
  }

  /**
   * Calculate confidence based on issues
   */
  private calculateConfidence(issues: ValidationIssue[]): number {
    if (issues.length === 0) return 1.0;

    // Simple confidence calculation based on severity
    const severityWeights = {
      error: 0.3,
      warning: 0.6,
      info: 0.9
    };

    const totalWeight = issues.reduce((sum, issue) => {
      return sum + (severityWeights[issue.severity] || 0.5);
    }, 0);

    return Math.min(1, totalWeight / issues.length);
  }

  /**
   * Calculate overall confidence from all responses
   */
  private calculateOverallConfidence(responses: LLMResponse[]): number {
    const validResponses = responses.filter(r => !r.error);
    
    if (validResponses.length === 0) return 0;

    const weightedConfidence = validResponses.reduce((sum, response) => {
      const provider = this.activeProviders.find(p => p.id === response.providerId);
      const weight = provider?.weight || 1;
      return sum + (response.confidence * weight);
    }, 0);

    const totalWeight = validResponses.reduce((sum, response) => {
      const provider = this.activeProviders.find(p => p.id === response.providerId);
      return sum + (provider?.weight || 1);
    }, 0);

    return weightedConfidence / totalWeight;
  }

  /**
   * Helper function for delays
   */
  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Update provider configuration
   */
  public updateProvider(providerId: string, updates: Partial<LLMProvider>): void {
    const index = this.config.providers.findIndex(p => p.id === providerId);
    
    if (index !== -1) {
      this.config.providers[index] = {
        ...this.config.providers[index],
        ...updates
      };
      
      // Re-filter providers
      this.activeProviders = this.filterProvidersByPrivacy(this.config.providers);
    }
  }

  /**
   * Get active providers
   */
  public getActiveProviders(): LLMProvider[] {
    return [...this.activeProviders];
  }

  /**
   * Set privacy mode
   */
  public setPrivacyMode(enabled: boolean): void {
    this.config.privacyMode = enabled;
    this.activeProviders = this.filterProvidersByPrivacy(this.config.providers);
  }
}
