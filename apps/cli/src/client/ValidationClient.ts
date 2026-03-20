import axios from 'axios';
import { loadConfig } from '../utils/config.js';
import { ValidationCache } from '../cache/ValidationCache.js';

export interface ValidationIssue {
  severity: 'error' | 'warning' | 'info' | 'hint';
  message: string;
  line: number;
  column: number;
  ruleId: string;
  source: string;
  fix?: {
    description: string;
    edits: Array<{
      range: { start: number; end: number };
      newText: string;
    }>;
  };
}

export interface ValidationResult {
  issues: ValidationIssue[];
  fileName: string;
  timestamp: string;
  duration: number;
  metadata?: {
    totalFiles?: number;
    totalNodes?: number;
    totalEdges?: number;
    workspaceGraphStats?: any;
    cached?: boolean;
    cacheHit?: boolean;
  };
}

export class ValidationClient {
  private apiUrl: string;
  private apiKey: string;
  private userId: string;
  private cache: ValidationCache;

  constructor() {
    const config = loadConfig();
    this.apiUrl = config.apiUrl || 'http://localhost:3000';
    this.apiKey = config.apiKey || 'test-api-key';
    this.userId = config.userId || 'cli-user';
    this.cache = new ValidationCache();
  }

  /**
   * Get cache statistics
   */
  getCacheStats() {
    return this.cache.getStats();
  }

  /**
   * Clear validation cache
   */
  clearCache(): void {
    this.cache.clear();
  }

  async validateFile(content: string, fileName: string, options: {
    language?: string;
    skipCache?: boolean;
    autoFix?: boolean;
  } = {}): Promise<ValidationResult> {
    // Check cache first (unless skipCache)
    if (!options.skipCache) {
      const cached = this.cache.get(fileName, content);
      if (cached) {
        return {
          ...cached,
          metadata: {
            ...cached.metadata,
            cached: true,
            cacheHit: true,
          }
        };
      }
    }

    try {
      const response = await axios.post(
        `${this.apiUrl}/api/v1/validate/sync`,
        {
          content,
          fileName,
          language: options.language || this.detectLanguage(fileName),
          userId: this.userId,
          userPlan: 'pro',
          mode: 'sync',
          preferences: {
            maxIssues: 100,
            autoFix: options.autoFix || false,
          },
          skipCache: options.skipCache,
        },
        {
          headers: {
            'X-API-Key': this.apiKey,
            'Content-Type': 'application/json',
          },
          timeout: 60000,
        }
      );

      const result = response.data?.data || response.data;
      
      const validationResult: ValidationResult = {
        issues: result.issues || [],
        fileName,
        timestamp: new Date().toISOString(),
        duration: result.duration || 0,
        metadata: {
          ...result.metadata,
          cached: false,
          cacheHit: false,
        },
      };

      // Store in cache (unless skipCache)
      if (!options.skipCache) {
        this.cache.set(fileName, content, validationResult, {
          language: options.language || this.detectLanguage(fileName),
        });
      }

      return validationResult;
    } catch (error) {
      if (axios.isAxiosError(error)) {
        throw new Error(`Validation failed: ${error.message}`);
      }
      throw error;
    }
  }

  private detectLanguage(fileName: string): string {
    const ext = fileName.split('.').pop()?.toLowerCase();
    const langMap: Record<string, string> = {
      'ts': 'typescript',
      'tsx': 'typescript',
      'js': 'javascript',
      'jsx': 'javascript',
      'py': 'python',
      'java': 'java',
      'go': 'go',
      'rs': 'rust',
    };
    return langMap[ext || ''] || 'typescript';
  }

  async chatWithAI(fileContent: string, fileName: string, message: string, history: any[] = []): Promise<string> {
    try {
      const response = await axios.post(
        `${this.apiUrl}/api/v1/chat`,
        {
          fileContent,
          fileName,
          message,
          history,
          userId: this.userId,
        },
        {
          headers: {
            'X-API-Key': this.apiKey,
            'Content-Type': 'application/json',
          },
          timeout: 60000,
        }
      );

      return response.data?.response || response.data?.message || 'No response from AI';
    } catch (error) {
      if (axios.isAxiosError(error)) {
        throw new Error(`Chat failed: ${error.message}`);
      }
      throw error;
    }
  }
}
