"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.IncrementalValidator = void 0;
exports.computeContentHash = computeContentHash;
exports.extractChangedSlices = extractChangedSlices;
const vscode = __importStar(require("vscode"));
const diffAnalyzer_1 = require("./diffAnalyzer");
/**
 * Compute hash of content using crypto (or fallback)
 */
function computeContentHash(content) {
    try {
        // Try to use crypto if available
        const crypto = require('crypto');
        return crypto.createHash('sha256').update(content).digest('hex').substring(0, 16);
    }
    catch {
        // Fallback to simple hash
        let hash = 0;
        for (let i = 0; i < content.length; i++) {
            const char = content.charCodeAt(i);
            hash = ((hash << 5) - hash) + char;
            hash = hash & hash;
        }
        return hash.toString(36);
    }
}
/**
 * Extract changed slices from file content with context
 * Returns array of slices for AI validation
 */
function extractChangedSlices(filePath, newContent, oldContent, contextLines = 5) {
    // If no previous content, return full file as single slice
    if (!oldContent) {
        const lines = newContent.split('\n');
        return [{
                sliceId: `${filePath}:full`,
                filePath,
                startLine: 1,
                endLine: lines.length,
                changedLines: Array.from({ length: lines.length }, (_, i) => i + 1),
                content: newContent,
                contextBefore: [],
                contextAfter: [],
                changeType: 'modified'
            }];
    }
    const diffAnalyzer = new diffAnalyzer_1.DiffAnalyzer();
    const diff = diffAnalyzer.computeDiff({
        originalContent: oldContent,
        newContent,
        fileName: filePath
    });
    const slices = [];
    const newLines = newContent.split('\n');
    // Process each affected range into a slice with context
    for (const range of diff.affectedRanges) {
        // Calculate slice boundaries with context
        const sliceStart = Math.max(1, range.startLine - contextLines);
        const sliceEnd = Math.min(newLines.length, range.endLine + contextLines);
        // Get context lines
        const contextBefore = newLines.slice(sliceStart - 1, range.startLine - 1);
        const contextAfter = newLines.slice(range.endLine, sliceEnd);
        // Get changed lines within this range
        const changedLines = [];
        if (range.type === 'added' || range.type === 'modified') {
            for (let i = range.startLine; i <= range.endLine; i++) {
                changedLines.push(i);
            }
        }
        // Build slice content
        const sliceContent = newLines.slice(sliceStart - 1, sliceEnd).join('\n');
        slices.push({
            sliceId: `${filePath}:${range.startLine}-${range.endLine}`,
            filePath,
            startLine: sliceStart,
            endLine: sliceEnd,
            changedLines,
            content: sliceContent,
            contextBefore,
            contextAfter,
            changeType: range.type
        });
    }
    return slices;
}
/**
 * Manages incremental validation for the VS Code extension
 */
class IncrementalValidator {
    constructor(diagnosticCollection, config) {
        this.diffAnalyzer = new diffAnalyzer_1.DiffAnalyzer();
        this.cache = new Map();
        this.diagnosticCollection = diagnosticCollection;
        this.previousContent = new Map();
        this.validationChains = new Map();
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
    async validateIncremental(document, fullValidator) {
        const uri = document.uri.toString();
        const run = async () => {
            const currentContent = document.getText();
            const previousContent = this.previousContent.get(uri);
            // If no previous content, run full validation
            if (!previousContent || !this.config.enabled) {
                const results = await fullValidator(currentContent);
                this.previousContent.set(uri, currentContent);
                this.cache.set(uri, {
                    hash: this.computeHash(currentContent),
                    content: currentContent,
                    results,
                    timestamp: Date.now()
                });
                this.updateDiagnostics(document, results);
                return results;
            }
            // Compute diff
            const input = {
                originalContent: previousContent,
                newContent: currentContent,
                fileName: document.fileName
            };
            const diffOutput = this.diffAnalyzer.computeDiff(input);
            // Check if changes are too large for incremental validation
            const totalChangedLines = diffOutput.changes.added.length + diffOutput.changes.modified.length;
            if (totalChangedLines > this.config.maxChangedLines) {
                // Fall back to full validation
                const results = await fullValidator(currentContent);
                this.previousContent.set(uri, currentContent);
                this.cache.set(uri, {
                    hash: this.computeHash(currentContent),
                    content: currentContent,
                    results,
                    timestamp: Date.now()
                });
                this.updateDiagnostics(document, results);
                return results;
            }
            // Get lines to validate with context
            const linesToValidate = this.diffAnalyzer.getLinesToValidate(input, this.config.contextLines);
            // Extract just the changed line numbers (not context lines)
            const changedLineNumbers = diffOutput.changes.added.map((a) => a.lineNumber)
                .concat(diffOutput.changes.modified.map((m) => m.lineNumber));
            // Validate only changed portions (but send full content with range)
            const partialResults = await this.validateLines(document, linesToValidate, currentContent, // Send FULL content
            changedLineNumbers, // Tell AI which lines actually changed
            fullValidator);
            // Merge with cached results for unchanged portions
            const mergedResults = this.mergeValidationResults(document, partialResults, diffOutput.affectedRanges);
            // Update cache and diagnostics
            this.previousContent.set(uri, currentContent);
            this.cache.set(uri, {
                hash: this.computeHash(currentContent),
                content: currentContent,
                results: mergedResults,
                timestamp: Date.now()
            });
            this.updateDiagnostics(document, mergedResults);
            return mergedResults;
        };
        const next = (this.validationChains.get(uri) || Promise.resolve([])).then(run, run);
        this.validationChains.set(uri, next);
        next.finally(() => {
            if (this.validationChains.get(uri) === next) {
                this.validationChains.delete(uri);
            }
        });
        return next;
    }
    /**
     * Validate specific lines of the document
     * FIXED: Sends full file content with changed lines marked for AI context
     */
    async validateLines(document, lines, fullContent, changedLineNumbers, validator) {
        if (lines.length === 0)
            return [];
        // Find the min and max changed lines
        const minLine = Math.min(...changedLineNumbers);
        const maxLine = Math.max(...changedLineNumbers);
        // Run validation on FULL content with selection range indicating changed lines
        // This gives AI full file context while focusing on changed section
        const results = await validator(fullContent, { startLine: minLine, endLine: maxLine });
        return results;
    }
    /**
     * Merge new validation results with cached results
     */
    mergeValidationResults(document, newResults, affectedRanges) {
        const uri = document.uri.toString();
        const cached = this.cache.get(uri);
        if (!cached || Date.now() - cached.timestamp > this.config.cacheTimeout) {
            // Cache expired or doesn't exist
            this.cache.set(uri, {
                hash: this.computeHash(document.getText()),
                content: document.getText(), // Store content for diff
                results: newResults,
                timestamp: Date.now()
            });
            return newResults;
        }
        // Filter out old results from affected ranges
        const filteredCached = cached.results.map(result => {
            const filteredIssues = result.issues.filter((issue) => {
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
        const merged = [];
        const processedValidators = new Set();
        // Add new results first
        for (const result of newResults) {
            merged.push(result);
            const validatorId = String(result.validatorId ?? result.metadata?.validatorId ?? result.metadata?.validatorName ?? 'unknown-validator');
            processedValidators.add(validatorId);
        }
        // Add cached results for validators not in new results
        for (const result of filteredCached) {
            const validatorId = String(result.validatorId ?? result.metadata?.validatorId ?? result.metadata?.validatorName ?? 'unknown-validator');
            if (!processedValidators.has(validatorId)) {
                merged.push(result);
            }
            else {
                // Merge issues from same validator
                const existingResult = merged.find(r => String(r.validatorId ?? r.metadata?.validatorId ?? r.metadata?.validatorName ?? 'unknown-validator') === validatorId);
                if (existingResult) {
                    existingResult.issues.push(...result.issues);
                }
            }
        }
        // Update cache with content
        this.cache.set(uri, {
            hash: this.computeHash(document.getText()),
            content: document.getText(), // Store content for diff
            results: merged,
            timestamp: Date.now()
        });
        return merged;
    }
    /**
     * Update VS Code diagnostics with validation results
     */
    updateDiagnostics(document, results) {
        const diagnostics = [];
        for (const result of results) {
            for (const issue of result.issues) {
                const range = new vscode.Range(new vscode.Position(Math.max(0, issue.line - 1), issue.column || 0), new vscode.Position(Math.max(0, (issue.endLine || issue.line) - 1), issue.endColumn || Number.MAX_SAFE_INTEGER));
                const severity = this.mapSeverity(issue.severity);
                const diagnostic = new vscode.Diagnostic(range, issue.message, severity);
                diagnostic.source = result.validatorId;
                diagnostic.code = issue.rule;
                if (issue.suggestion) {
                    diagnostic.relatedInformation = [
                        new vscode.DiagnosticRelatedInformation(new vscode.Location(document.uri, range), `Suggestion: ${issue.suggestion}`)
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
    mapSeverity(severity) {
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
     * Uses crypto when available, falls back to simple hash
     */
    computeHash(content) {
        return computeContentHash(content);
    }
    /**
     * Check if file has changed based on hash
     * Returns null if no previous content (new file)
     */
    hasFileChanged(filePath, content) {
        const currentHash = computeContentHash(content);
        const cached = this.cache.get(filePath);
        if (!cached) {
            return { changed: true, oldContent: null };
        }
        const hashChanged = cached.hash !== currentHash;
        return {
            changed: hashChanged,
            oldContent: hashChanged ? cached.content : null
        };
    }
    /**
     * Extract slices for AI validation from file content
     * Uses 5 lines of context above and below changes
     */
    extractSlicesForValidation(filePath, content) {
        const { changed, oldContent } = this.hasFileChanged(filePath, content);
        if (!changed) {
            // File unchanged - can skip validation
            return { slices: [], skipValidation: true };
        }
        // Extract slices with 5 lines of context
        const slices = extractChangedSlices(filePath, content, oldContent, 5);
        // Update cache with new content
        this.updateCache(filePath, content, []);
        return { slices, skipValidation: false };
    }
    /**
     * Update cache entry for file
     */
    updateCache(filePath, content, results) {
        this.cache.set(filePath, {
            hash: computeContentHash(content),
            content, // Store full content for diff
            results,
            timestamp: Date.now()
        });
    }
    /**
     * Clear cache for a specific document
     */
    clearCache(uri) {
        if (uri) {
            this.cache.delete(uri.toString());
            this.previousContent.delete(uri.toString());
        }
        else {
            this.cache.clear();
            this.previousContent.clear();
        }
    }
    /**
     * Get cache statistics
     */
    getCacheStats() {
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
exports.IncrementalValidator = IncrementalValidator;
//# sourceMappingURL=incrementalValidator.js.map