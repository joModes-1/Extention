import * as vscode from 'vscode';
import { DiffAnalyzer, IncrementalValidationInput, AffectedRange } from './diffAnalyzer';
import { ValidationResult, ValidationIssue } from '../types';

export interface IncrementalValidationConfig {
  enabled: boolean;
  contextLines: number;
  cacheTimeout: number;
  maxChangedLines: number;
}

export interface CachedValidation {
  hash: string;
  results: ValidationResult[];
  timestamp: number;
}

/**
 * Manages incremental validation for the VS Code extension
 */
export class IncrementalValidator {
  private diffAnalyzer: DiffAnalyzer;
  private cache: Map<string, CachedValidation>;
  private config: IncrementalValidationConfig;
  private diagnosticCollection: vscode.DiagnosticCollection;
  private previousContent: Map<string, string>;
  
  constructor(
    diagnosticCollection: vscode.DiagnosticCollection,
    config?: Partial<IncrementalValidationConfig>
  ) {
    this.diffAnalyzer = new DiffAnalyzer();
    this.cache = new Map();
    this.diagnosticCollection = diagnosticCollection;
    this.previousContent = new Map();
    this.config = {
      enabled: true,
      contextLines: 2,
      cacheTimeout: 60000, // 1 minute
      maxChangedLines: 1000,
      ...config
    };
  }
  
  /**
   * Validate only changed portions of the document
   */
  public async validateIncremental(
    document: vscode.TextDocument,
    fullValidator: (content: string) => Promise<ValidationResult[]>
  ): Promise<ValidationResult[]> {
    const uri = document.uri.toString();
    const currentContent = document.getText();
    const previousContent = this.previousContent.get(uri);
    
    // If no previous content, run full validation
    if (!previousContent || !this.config.enabled) {
      const results = await fullValidator(currentContent);
      this.previousContent.set(uri, currentContent);
      this.updateDiagnostics(document, results);
      return results;
    }
    
    // Compute diff
    const input: IncrementalValidationInput = {
      originalContent: previousContent,
      newContent: currentContent,
      fileName: document.fileName
    };
    
    const diffOutput = this.diffAnalyzer.computeDiff(input);
    
    // Check if changes are too large for incremental validation
    const totalChangedLines = 
      diffOutput.changes.added.length + 
      diffOutput.changes.modified.length;
    
    if (totalChangedLines > this.config.maxChangedLines) {
      // Fall back to full validation
      const results = await fullValidator(currentContent);
      this.previousContent.set(uri, currentContent);
      this.updateDiagnostics(document, results);
      return results;
    }
    
    // Get lines to validate with context
    const linesToValidate = this.diffAnalyzer.getLinesToValidate(
      input,
      this.config.contextLines
    );
    
    // Validate only changed portions
    const partialResults = await this.validateLines(
      document,
      linesToValidate,
      fullValidator
    );
    
    // Merge with cached results for unchanged portions
    const mergedResults = this.mergeValidationResults(
      document,
      partialResults,
      diffOutput.affectedRanges
    );
    
    // Update cache and diagnostics
    this.previousContent.set(uri, currentContent);
    this.updateDiagnostics(document, mergedResults);
    
    return mergedResults;
  }
  
  /**
   * Validate specific lines of the document
   */
  private async validateLines(
    document: vscode.TextDocument,
    lines: { lineNumber: number; content: string }[],
    validator: (content: string) => Promise<ValidationResult[]>
  ): Promise<ValidationResult[]> {
    if (lines.length === 0) return [];
    
    // Create partial content for validation
    const partialContent = lines.map(l => l.content).join('\n');
    
    // Run validation on partial content
    const results = await validator(partialContent);
    
    // Adjust line numbers to match original document
    const adjustedResults = results.map(result => {
      const adjustedIssues = result.issues.map((issue: ValidationIssue) => {
        // Find the corresponding line in the original document
        const lineIndex = Math.min(issue.line - 1, lines.length - 1);
        const originalLine = lines[lineIndex]?.lineNumber || issue.line;
        
        return {
          ...issue,
          line: originalLine,
          endLine: issue.endLine ? originalLine + (issue.endLine - issue.line) : undefined
        };
      });
      
      return {
        ...result,
        issues: adjustedIssues
      };
    });
    
    return adjustedResults;
  }
  
  /**
   * Merge new validation results with cached results
   */
  private mergeValidationResults(
    document: vscode.TextDocument,
    newResults: ValidationResult[],
    affectedRanges: AffectedRange[]
  ): ValidationResult[] {
    const uri = document.uri.toString();
    const cached = this.cache.get(uri);
    
    if (!cached || Date.now() - cached.timestamp > this.config.cacheTimeout) {
      // Cache expired or doesn't exist
      this.cache.set(uri, {
        hash: this.computeHash(document.getText()),
        results: newResults,
        timestamp: Date.now()
      });
      return newResults;
    }
    
    // Filter out old results from affected ranges
    const filteredCached = cached.results.map(result => {
      const filteredIssues = result.issues.filter((issue: ValidationIssue) => {
        // Check if issue is in any affected range
        for (const range of affectedRanges) {
          if (issue.line >= range.startLine && issue.line <= range.endLine) {
            return false; // Remove issues in affected ranges
          }
        }
        return true;
      });
      
      return {
        ...result,
        issues: filteredIssues
      };
    });
    
    // Merge results
    const merged: ValidationResult[] = [];
    const processedValidators = new Set<string>();
    
    // Add new results first
    for (const result of newResults) {
      merged.push(result);
      const validatorId = String((result as any).validatorId ?? (result as any).metadata?.validatorId ?? (result as any).metadata?.validatorName ?? 'unknown-validator');
      processedValidators.add(validatorId);
    }
    
    // Add cached results for validators not in new results
    for (const result of filteredCached) {
      const validatorId = String((result as any).validatorId ?? (result as any).metadata?.validatorId ?? (result as any).metadata?.validatorName ?? 'unknown-validator');
      if (!processedValidators.has(validatorId)) {
        merged.push(result);
      } else {
        // Merge issues from same validator
        const existingResult = merged.find(r => String((r as any).validatorId ?? (r as any).metadata?.validatorId ?? (r as any).metadata?.validatorName ?? 'unknown-validator') === validatorId);
        if (existingResult) {
          existingResult.issues.push(...result.issues);
        }
      }
    }
    
    // Update cache
    this.cache.set(uri, {
      hash: this.computeHash(document.getText()),
      results: merged,
      timestamp: Date.now()
    });
    
    return merged;
  }
  
  /**
   * Update VS Code diagnostics with validation results
   */
  private updateDiagnostics(
    document: vscode.TextDocument,
    results: ValidationResult[]
  ): void {
    const diagnostics: vscode.Diagnostic[] = [];
    
    for (const result of results) {
      for (const issue of result.issues) {
        const range = new vscode.Range(
          new vscode.Position(Math.max(0, issue.line - 1), issue.column || 0),
          new vscode.Position(
            Math.max(0, (issue.endLine || issue.line) - 1),
            issue.endColumn || Number.MAX_SAFE_INTEGER
          )
        );
        
        const severity = this.mapSeverity(issue.severity);
        const diagnostic = new vscode.Diagnostic(
          range,
          issue.message,
          severity
        );
        
        diagnostic.source = result.validatorId;
        diagnostic.code = issue.rule;
        
        if (issue.suggestion) {
          diagnostic.relatedInformation = [
            new vscode.DiagnosticRelatedInformation(
              new vscode.Location(document.uri, range),
              `Suggestion: ${issue.suggestion}`
            )
          ];
        }
        
        diagnostics.push(diagnostic);
      }
    }
    
    this.diagnosticCollection.set(document.uri, diagnostics);
  }
  
  /**
   * Map validation severity to VS Code diagnostic severity
   */
  private mapSeverity(severity: string): vscode.DiagnosticSeverity {
    switch (severity.toLowerCase()) {
      case 'error':
        return vscode.DiagnosticSeverity.Error;
      case 'warning':
        return vscode.DiagnosticSeverity.Warning;
      case 'info':
        return vscode.DiagnosticSeverity.Information;
      case 'hint':
        return vscode.DiagnosticSeverity.Hint;
      default:
        return vscode.DiagnosticSeverity.Information;
    }
  }
  
  /**
   * Compute hash of content for caching
   */
  private computeHash(content: string): string {
    // Simple hash for demo - in production use crypto
    let hash = 0;
    for (let i = 0; i < content.length; i++) {
      const char = content.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash;
    }
    return hash.toString(36);
  }
  
  /**
   * Clear cache for a specific document
   */
  public clearCache(uri?: vscode.Uri): void {
    if (uri) {
      this.cache.delete(uri.toString());
      this.previousContent.delete(uri.toString());
    } else {
      this.cache.clear();
      this.previousContent.clear();
    }
  }
  
  /**
   * Get cache statistics
   */
  public getCacheStats(): {
    size: number;
    documents: number;
    oldestEntry: number;
  } {
    let oldestTimestamp = Date.now();
    
    for (const [, cached] of this.cache) {
      if (cached.timestamp < oldestTimestamp) {
        oldestTimestamp = cached.timestamp;
      }
    }
    
    return {
      size: this.cache.size,
      documents: this.previousContent.size,
      oldestEntry: oldestTimestamp
    };
  }
}
