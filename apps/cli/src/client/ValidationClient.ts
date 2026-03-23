import axios from 'axios';
import { loadConfig } from '../utils/config.js';
import { ValidationCache } from '../cache/ValidationCache.js';

export interface ValidationIssue {
  severity: 'error' | 'warning' | 'info' | 'hint';
  message: string;
  line?: number;
  column?: number;
  range?: {
    startLine: number;
    startCol: number;
    endLine: number;
    endCol: number;
  };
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

function getLineCol(issue: ValidationIssue): { line: number; column: number } {
  if (issue.range) {
    return { line: issue.range.startLine, column: issue.range.startCol };
  }
  return { line: 1, column: 1 };
}

export function formatTable(result: ValidationResult): string {
  const { issues, fileName } = result;

  if (issues.length === 0) {
    return `No issues found in ${fileName}`;
  }

  // Calculate column widths
  const severityWidth = 10;
  const lineWidth = 10;
  const ruleWidth = 20;
  const messageWidth = 50;

  // Header
  let output = '\n';
  output += `Validation Results: ${fileName}\n`;
  output += '─'.repeat(severityWidth + lineWidth + ruleWidth + messageWidth + 10) + '\n';
  output += `Severity${' '.repeat(severityWidth - 8)} │ Line:Col${' '.repeat(lineWidth - 7)} │ Rule${' '.repeat(ruleWidth - 4)} │ Message\n`;
  output += '─'.repeat(severityWidth + lineWidth + ruleWidth + messageWidth + 10) + '\n';

  // Issues
  for (const issue of issues) {
    const { line, column } = getLineCol(issue);
    const severity = issue.severity.padEnd(severityWidth);
    const lineCol = `${line}:${column}`.padEnd(lineWidth);
    const rule = (issue.ruleId?.substring(0, ruleWidth - 1) || 'unknown').padEnd(ruleWidth);
    const message = (issue.message?.substring(0, messageWidth - 1) || 'No message');

    output += `${severity} │ ${lineCol} │ ${rule} │ ${message}\n`;
  }

  output += '─'.repeat(severityWidth + lineWidth + ruleWidth + messageWidth + 10) + '\n';

  return output;
}

export function formatIssue(fileName: string, issue: ValidationIssue): string {
  const line = issue.range?.startLine || 1;
  const column = issue.range?.startCol || 1;
  return `${fileName}:${line}:${column} - ${issue.severity} - ${issue.message} (${issue.ruleId || 'unknown'})`;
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
