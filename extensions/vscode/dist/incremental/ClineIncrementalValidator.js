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
exports.ClineIncrementalValidator = void 0;
const vscode = __importStar(require("vscode"));
const crypto_1 = require("crypto");
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
/**
 * Computes SHA256 hash of content
 */
function computeHash(content) {
    return (0, crypto_1.createHash)('sha256').update(content).digest('hex');
}
/**
 * Line-by-line diff analyzer
 */
class LineDiffAnalyzer {
    /**
     * Compare two text contents and identify changed ranges
     */
    analyzeDiff(oldContent, newContent) {
        const oldLines = oldContent.split('\n');
        const newLines = newContent.split('\n');
        const changes = [];
        let i = 0;
        let j = 0;
        while (i < oldLines.length || j < newLines.length) {
            // Skip matching lines
            while (i < oldLines.length && j < newLines.length && oldLines[i] === newLines[j]) {
                i++;
                j++;
            }
            if (i >= oldLines.length && j >= newLines.length) {
                break;
            }
            // Find the extent of changes
            const changeStartOld = i;
            const changeStartNew = j;
            // Look ahead to find where lines match again
            let matchFound = false;
            let lookAhead = 1;
            while (!matchFound && lookAhead <= Math.max(oldLines.length - i, newLines.length - j)) {
                // Check if old[i+lookAhead] matches new[j]
                if (i + lookAhead < oldLines.length && oldLines[i + lookAhead] === newLines[j]) {
                    // Lines removed in old
                    changes.push({
                        startLine: changeStartNew + 1,
                        endLine: changeStartNew,
                        type: 'removed',
                        oldContent: oldLines.slice(changeStartOld, changeStartOld + lookAhead).join('\n')
                    });
                    i += lookAhead;
                    matchFound = true;
                    break;
                }
                // Check if old[i] matches new[j+lookAhead]
                if (j + lookAhead < newLines.length && oldLines[i] === newLines[j + lookAhead]) {
                    // Lines added in new
                    changes.push({
                        startLine: changeStartNew + 1,
                        endLine: changeStartNew + lookAhead,
                        type: 'added',
                        newContent: newLines.slice(changeStartNew, changeStartNew + lookAhead).join('\n')
                    });
                    j += lookAhead;
                    matchFound = true;
                    break;
                }
                // Check if lines are modified (both old and new have changes)
                if (i + lookAhead < oldLines.length && j + lookAhead < newLines.length &&
                    oldLines[i + lookAhead] === newLines[j + lookAhead]) {
                    changes.push({
                        startLine: changeStartNew + 1,
                        endLine: changeStartNew + lookAhead,
                        type: 'modified',
                        oldContent: oldLines.slice(changeStartOld, changeStartOld + lookAhead).join('\n'),
                        newContent: newLines.slice(changeStartNew, changeStartNew + lookAhead).join('\n')
                    });
                    i += lookAhead;
                    j += lookAhead;
                    matchFound = true;
                    break;
                }
                lookAhead++;
            }
            // No match found - remaining lines are all changes
            if (!matchFound) {
                const remainingOld = oldLines.length - i;
                const remainingNew = newLines.length - j;
                if (remainingOld > 0 && remainingNew > 0) {
                    changes.push({
                        startLine: j + 1,
                        endLine: j + remainingNew,
                        type: 'modified',
                        oldContent: oldLines.slice(i).join('\n'),
                        newContent: newLines.slice(j).join('\n')
                    });
                }
                else if (remainingOld > 0) {
                    changes.push({
                        startLine: j + 1,
                        endLine: j,
                        type: 'removed',
                        oldContent: oldLines.slice(i).join('\n')
                    });
                }
                else if (remainingNew > 0) {
                    changes.push({
                        startLine: j + 1,
                        endLine: j + remainingNew,
                        type: 'added',
                        newContent: newLines.slice(j).join('\n')
                    });
                }
                break;
            }
        }
        const totalLinesChanged = changes.reduce((sum, c) => {
            if (c.type === 'added')
                return sum + (c.endLine - c.startLine + 1);
            if (c.type === 'removed')
                return sum + 1;
            return sum + (c.endLine - c.startLine + 1);
        }, 0);
        return {
            changed: changes.length > 0,
            ranges: changes,
            totalLinesChanged,
            oldLineCount: oldLines.length,
            newLineCount: newLines.length
        };
    }
    /**
     * Expand change ranges to include context lines
     */
    addContext(ranges, totalLines, contextLines) {
        return ranges.map(range => ({
            ...range,
            startLine: Math.max(1, range.startLine - contextLines),
            endLine: Math.min(totalLines, range.endLine + contextLines)
        }));
    }
    /**
     * Check if a line number falls within any of the change ranges
     */
    isInChangeRange(line, ranges) {
        return ranges.some(r => line >= r.startLine && line <= r.endLine);
    }
}
/**
 * Maps line numbers from old content to new content after edits
 */
class LineNumberMapper {
    constructor(oldContent, newContent) {
        this.oldToNew = new Map();
        this.newToOld = new Map();
        this.buildMapping(oldContent, newContent);
    }
    buildMapping(oldContent, newContent) {
        const oldLines = oldContent.split('\n');
        const newLines = newContent.split('\n');
        let oldIdx = 0;
        let newIdx = 0;
        while (oldIdx < oldLines.length || newIdx < newLines.length) {
            if (oldIdx < oldLines.length && newIdx < newLines.length &&
                oldLines[oldIdx] === newLines[newIdx]) {
                // Lines match
                this.oldToNew.set(oldIdx + 1, newIdx + 1);
                this.newToOld.set(newIdx + 1, oldIdx + 1);
                oldIdx++;
                newIdx++;
            }
            else {
                // Find next matching line
                let found = false;
                let lookAhead = 1;
                while (!found && lookAhead <= 10 &&
                    (oldIdx + lookAhead < oldLines.length || newIdx + lookAhead < newLines.length)) {
                    // Check if lines ahead match
                    if (oldIdx + lookAhead < oldLines.length && newIdx + lookAhead < newLines.length &&
                        oldLines[oldIdx + lookAhead] === newLines[newIdx + lookAhead]) {
                        // Mark intervening lines as unmapped (changed)
                        for (let i = 0; i < lookAhead && oldIdx + i < oldLines.length; i++) {
                            this.oldToNew.set(oldIdx + i + 1, -1); // -1 means deleted
                        }
                        for (let i = 0; i < lookAhead && newIdx + i < newLines.length; i++) {
                            this.newToOld.set(newIdx + i + 1, -1); // -1 means new
                        }
                        oldIdx += lookAhead;
                        newIdx += lookAhead;
                        found = true;
                        break;
                    }
                    lookAhead++;
                }
                if (!found) {
                    // Remaining lines don't match
                    break;
                }
            }
        }
    }
    /**
     * Map a line number from old content to new content
     * Returns -1 if the line was deleted, or the new line number
     */
    mapOldToNew(oldLine) {
        return this.oldToNew.get(oldLine) ?? -1;
    }
    /**
     * Map a line number from new content to old content
     * Returns -1 if the line is new, or the old line number
     */
    mapNewToOld(newLine) {
        return this.newToOld.get(newLine) ?? -1;
    }
    /**
     * Check if an issue in old content still exists at new location
     */
    isIssueStillValid(oldIssueLine, changeRanges) {
        const newLine = this.mapOldToNew(oldIssueLine);
        if (newLine === -1)
            return false; // Line was deleted
        // Check if the issue is in a changed range
        return !changeRanges.some(r => oldIssueLine >= r.startLine && oldIssueLine <= r.endLine);
    }
}
/**
 * Cline's improved incremental validation system
 */
class ClineIncrementalValidator {
    constructor(diagnosticCollection, context, config) {
        this.snapshots = new Map();
        this.resultsCache = new Map();
        this.diskCacheDir = '';
        this.indexFile = '';
        this.diagnosticCollection = diagnosticCollection;
        this.context = context;
        this.diffAnalyzer = new LineDiffAnalyzer();
        this.config = {
            enabled: true,
            maxLinesForIncremental: 500,
            contextLines: 3,
            cacheTtlMs: 24 * 60 * 60 * 1000, // 24 hours - everlasting cache
            maxCacheSize: 1000, // Increased for persistence
            ...config
        };
        // Setup disk cache in VS Code's global storage (persists across restarts)
        if (this.context) {
            this.diskCacheDir = path.join(this.context.globalStoragePath, 'validation-cache');
            this.indexFile = path.join(this.diskCacheDir, 'index.json');
            console.log(`[ClineIncremental] Disk cache location: ${this.diskCacheDir}`);
            this.ensureDirectory();
            this.loadDiskCache();
            this.loadSnapshots();
            console.log(`[ClineIncremental] Cache ready: ${this.resultsCache.size} entries, ${this.snapshots.size} snapshots`);
        }
        else {
            console.log('[ClineIncremental] No ExtensionContext - using memory-only cache');
        }
    }
    /**
     * Main validation entry point
     * Returns cached results if file unchanged, or runs incremental/full validation
     */
    async validate(document, fullValidator) {
        const uri = document.uri.toString();
        const filePath = document.fileName;
        const currentContent = document.getText();
        const currentHash = computeHash(currentContent);
        console.log(`[ClineIncremental] Starting validation for: ${filePath}`);
        console.log(`[ClineIncremental] Content hash: ${currentHash.substring(0, 16)}...`);
        // Check if we have a previous snapshot
        const snapshot = this.snapshots.get(uri);
        if (!snapshot || !this.config.enabled) {
            console.log('[ClineIncremental] No previous snapshot or disabled - running full validation');
            return this.runFullValidation(uri, filePath, currentContent, currentHash, fullValidator);
        }
        // Check if content changed
        if (snapshot.hash === currentHash) {
            console.log('[ClineIncremental] File UNCHANGED - checking disk cache');
            const cached = this.getCachedResults(uri, currentHash);
            if (cached.issues.length > 0 || cached.metadata.validatorVersion === 'cached') {
                console.log(`[ClineIncremental] DISK CACHE HIT: Returning ${cached.issues.length} cached issues (no API call!)`);
                return cached;
            }
            console.log('[ClineIncremental] Cache not available, running full validation');
            return this.runFullValidation(uri, filePath, currentContent, currentHash, fullValidator);
        }
        // Analyze what changed
        const diff = this.diffAnalyzer.analyzeDiff(snapshot.content, currentContent);
        console.log(`[ClineIncremental] Changes detected: ${diff.totalLinesChanged} lines in ${diff.ranges.length} ranges`);
        // Decide: incremental or full validation?
        if (diff.totalLinesChanged > this.config.maxLinesForIncremental) {
            console.log(`[ClineIncremental] Too many changes (${diff.totalLinesChanged} > ${this.config.maxLinesForIncremental}) - running full validation`);
            return this.runFullValidation(uri, filePath, currentContent, currentHash, fullValidator);
        }
        // Run incremental validation
        return this.runIncrementalValidation(uri, filePath, snapshot, currentContent, currentHash, diff, fullValidator);
    }
    /**
     * Run full file validation and cache results
     */
    async runFullValidation(uri, filePath, content, hash, validator) {
        console.log('[ClineIncremental] Running FULL validation');
        // Update snapshot
        this.snapshots.set(uri, {
            content,
            hash,
            lineCount: content.split('\n').length,
            timestamp: Date.now()
        });
        // Run validation
        const result = await validator(content, filePath);
        // Cache results
        this.cacheResults(uri, hash, hash, result);
        // Update diagnostics
        this.updateDiagnostics(uri, result.issues);
        console.log(`[ClineIncremental] Full validation complete: ${result.issues.length} issues`);
        return result;
    }
    /**
     * Run incremental validation on only changed portions
     */
    async runIncrementalValidation(uri, filePath, oldSnapshot, newContent, newHash, diff, validator) {
        console.log('[ClineIncremental] Running INCREMENTAL validation');
        // Get old cached results
        const oldCache = this.resultsCache.get(uri);
        if (!oldCache || oldCache.fileHash !== oldSnapshot.hash) {
            console.log('[ClineIncremental] No valid cache - falling back to full validation');
            return this.runFullValidation(uri, filePath, newContent, newHash, validator);
        }
        // Create line mapper to track line number changes
        const lineMapper = new LineNumberMapper(oldSnapshot.content, newContent);
        // Filter out issues from changed ranges (they need re-validation)
        const unchangedIssues = oldCache.issues.filter(issue => {
            // Extract line from range if line field is missing
            const line = issue.line || issue.range?.startLine || (issue.range?.start?.line + 1) || 1;
            const stillValid = lineMapper.isIssueStillValid(line, diff.ranges);
            if (!stillValid) {
                console.log(`[ClineIncremental] Issue at line ${line} in changed range - will re-validate`);
            }
            return stillValid;
        });
        // Map unchanged issues to new line numbers
        const mappedUnchangedIssues = unchangedIssues.map(issue => {
            const oldLine = issue.line || issue.range?.startLine || (issue.range?.start?.line + 1) || 1;
            const newLine = lineMapper.mapOldToNew(oldLine) || oldLine;
            return {
                ...issue,
                line: newLine,
                endLine: issue.endLine ? lineMapper.mapOldToNew(issue.endLine) || issue.endLine : undefined
            };
        });
        console.log(`[ClineIncremental] Preserved ${mappedUnchangedIssues.length} unchanged issues`);
        // For incremental mode, send only changed lines + context to API
        // This dramatically reduces token usage for small changes
        const changedRanges = diff.ranges.map(r => ({ startLine: r.startLine, endLine: r.endLine }));
        // Add context lines around changes (10 lines before and after)
        const contextLines = 10;
        const lines = newContent.split('\n');
        const totalLines = lines.length;
        // Merge overlapping ranges and add context
        const mergedRanges = this.mergeRangesWithContext(changedRanges, totalLines, contextLines);
        console.log(`[ClineIncremental] Sending partial validation request with ${mergedRanges.length} range(s):`);
        mergedRanges.forEach((r, i) => {
            console.log(`  Range ${i + 1}: lines ${r.startLine}-${r.endLine} (${r.endLine - r.startLine + 1} lines)`);
        });
        // Pass line ranges to validator - API will only validate these lines
        const result = await validator(newContent, filePath, mergedRanges);
        // Merge new results with preserved unchanged issues
        // Strategy: New validation takes precedence for changed ranges
        const newIssues = result.issues.filter(issue => {
            // Keep new issues from changed ranges
            return diff.ranges.some(r => issue.line >= r.startLine && issue.line <= r.endLine);
        });
        // Also add any issues from unchanged ranges that weren't in old cache
        const additionalNewIssues = result.issues.filter(issue => {
            const inChangedRange = diff.ranges.some(r => issue.line >= r.startLine && issue.line <= r.endLine);
            if (inChangedRange)
                return false;
            // Check if this issue already exists in unchanged cache
            const exists = mappedUnchangedIssues.some(oldIssue => oldIssue.line === issue.line &&
                oldIssue.validator === issue.validator &&
                oldIssue.message === issue.message);
            return !exists;
        });
        const mergedIssues = [...mappedUnchangedIssues, ...newIssues, ...additionalNewIssues];
        // Remove duplicates (same line, same validator, similar message)
        const dedupedIssues = this.deduplicateIssues(mergedIssues);
        const mergedMetadata = {
            validatorVersion: result.metadata?.validatorVersion || '1.0.0',
            executionTime: result.metadata?.executionTime || 0,
            validatorsUsed: result.metadata?.validatorsUsed || ['incremental']
        };
        const mergedResult = {
            ...result,
            issues: dedupedIssues,
            metadata: mergedMetadata
        };
        // Update snapshot and cache
        this.snapshots.set(uri, {
            content: newContent,
            hash: newHash,
            lineCount: newContent.split('\n').length,
            timestamp: Date.now()
        });
        // FIXED: Use newHash as fileHash so next validation matches correctly
        this.cacheResults(uri, newHash, newHash, mergedResult);
        // Update diagnostics
        this.updateDiagnostics(uri, dedupedIssues);
        console.log(`[ClineIncremental] Incremental validation complete: ${dedupedIssues.length} issues total`);
        console.log(`[ClineIncremental]   - Unchanged: ${mappedUnchangedIssues.length}`);
        console.log(`[ClineIncremental]   - New/Re-validated: ${newIssues.length + additionalNewIssues.length}`);
        return mergedResult;
    }
    /**
     * Get cached results for unchanged file
     */
    getCachedResults(uri, hash) {
        const cache = this.resultsCache.get(uri);
        if (cache && cache.fullFileHash === hash) {
            const age = Date.now() - cache.validatedAt;
            if (age < cache.ttl) {
                console.log(`[ClineIncremental] Cache HIT: ${cache.issues.length} issues (age: ${Math.round(age / 1000)}s)`);
                const metadata = {
                    validatorVersion: 'cached',
                    executionTime: 0,
                    validatorsUsed: ['cache']
                };
                return {
                    issues: cache.issues,
                    metadata
                };
            }
            else {
                console.log(`[ClineIncremental] Cache EXPIRED (age: ${Math.round(age / 1000)}s > TTL: ${Math.round(cache.ttl / 1000)}s)`);
            }
        }
        else if (cache) {
            console.log('[ClineIncremental] Cache hash mismatch - need revalidation');
        }
        // No valid cache - return marker that indicates cache miss
        return {
            issues: [],
            metadata: {
                validatorVersion: 'no-cache',
                executionTime: 0,
                validatorsUsed: []
            }
        };
    }
    /**
     * Cache validation results
     */
    cacheResults(uri, oldHash, newHash, result) {
        // Manage cache size
        if (this.resultsCache.size >= this.config.maxCacheSize) {
            const oldest = Array.from(this.resultsCache.entries())
                .sort((a, b) => a[1].validatedAt - b[1].validatedAt)[0];
            if (oldest) {
                this.resultsCache.delete(oldest[0]);
            }
        }
        this.resultsCache.set(uri, {
            fileHash: newHash,
            fullFileHash: newHash,
            issues: result.issues,
            validatedAt: Date.now(),
            ttl: this.config.cacheTtlMs
        });
        // Save to disk for persistence across restarts
        this.saveDiskCache();
        this.saveSnapshots();
        console.log(`[ClineIncremental] Cached ${result.issues.length} issues for ${uri}`);
        console.log(`[ClineIncremental] Disk cache saved: ${this.resultsCache.size} entries total`);
    }
    /**
     * Disk cache persistence methods
     */
    ensureDirectory() {
        if (!this.diskCacheDir)
            return;
        if (!fs.existsSync(this.diskCacheDir)) {
            fs.mkdirSync(this.diskCacheDir, { recursive: true });
        }
    }
    loadDiskCache() {
        if (!this.indexFile || !fs.existsSync(this.indexFile)) {
            console.log('[ClineIncremental] No disk cache file found (first run)');
            return;
        }
        try {
            const data = fs.readFileSync(this.indexFile, 'utf-8');
            const entries = JSON.parse(data);
            const now = Date.now();
            let loaded = 0;
            for (const { uri, entry } of entries) {
                if (!entry.ttl || now - entry.validatedAt < entry.ttl) {
                    this.resultsCache.set(uri, entry);
                    loaded++;
                }
            }
            console.log(`[ClineIncremental] LOADED from disk: ${loaded} entries (${entries.length - loaded} expired)`);
            console.log(`[ClineIncremental] Disk cache file: ${this.indexFile}`);
        }
        catch (e) {
            console.error('[ClineIncremental] Failed to load disk cache:', e);
        }
    }
    saveDiskCache() {
        if (!this.context || !this.indexFile)
            return;
        const entries = Array.from(this.resultsCache.entries()).map(([uri, entry]) => ({
            uri, entry
        }));
        try {
            fs.writeFileSync(this.indexFile, JSON.stringify(entries, null, 2));
            console.log(`[ClineIncremental] SAVED to disk: ${entries.length} entries at ${this.indexFile}`);
        }
        catch (e) {
            console.error('[ClineIncremental] Failed to save disk cache:', e);
        }
    }
    loadSnapshots() {
        if (!this.context)
            return;
        const snapshotFile = path.join(this.diskCacheDir, 'snapshots.json');
        if (!fs.existsSync(snapshotFile))
            return;
        try {
            const data = fs.readFileSync(snapshotFile, 'utf-8');
            const entries = JSON.parse(data);
            for (const { uri, snapshot } of entries) {
                this.snapshots.set(uri, snapshot);
            }
            console.log(`[ClineIncremental] Loaded ${entries.length} snapshots from disk`);
        }
        catch (e) {
            console.error('[ClineIncremental] Failed to load snapshots:', e);
        }
    }
    saveSnapshots() {
        if (!this.context)
            return;
        const snapshotFile = path.join(this.diskCacheDir, 'snapshots.json');
        const entries = Array.from(this.snapshots.entries()).map(([uri, snapshot]) => ({
            uri, snapshot
        }));
        try {
            fs.writeFileSync(snapshotFile, JSON.stringify(entries, null, 2));
        }
        catch (e) {
            console.error('[ClineIncremental] Failed to save snapshots:', e);
        }
    }
    /**
     * Remove duplicate issues
     */
    deduplicateIssues(issues) {
        const seen = new Set();
        return issues.filter(issue => {
            const key = `${issue.line}:${issue.column}:${issue.validator}:${issue.message.substring(0, 50)}`;
            if (seen.has(key))
                return false;
            seen.add(key);
            return true;
        });
    }
    /**
     * Merge overlapping ranges and add context lines
     */
    mergeRangesWithContext(ranges, totalLines, contextLines) {
        if (ranges.length === 0)
            return [];
        // Sort by start line
        const sorted = [...ranges].sort((a, b) => a.startLine - b.startLine);
        // Add context and merge overlapping ranges
        const merged = [];
        let current = {
            startLine: Math.max(1, sorted[0].startLine - contextLines),
            endLine: Math.min(totalLines, sorted[0].endLine + contextLines)
        };
        for (let i = 1; i < sorted.length; i++) {
            const range = sorted[i];
            const startWithContext = Math.max(1, range.startLine - contextLines);
            const endWithContext = Math.min(totalLines, range.endLine + contextLines);
            // Check if ranges overlap or are adjacent (within context)
            if (startWithContext <= current.endLine + 1) {
                // Merge ranges
                current.endLine = Math.max(current.endLine, endWithContext);
            }
            else {
                // Save current and start new
                merged.push({ ...current });
                current = { startLine: startWithContext, endLine: endWithContext };
            }
        }
        // Add final range
        merged.push(current);
        return merged;
    }
    /**
     * Update VS Code diagnostics
     */
    updateDiagnostics(uri, issues) {
        const vscodeUri = vscode.Uri.parse(uri);
        const diagnostics = [];
        for (const issue of issues) {
            const range = new vscode.Range(new vscode.Position(Math.max(0, issue.line - 1), issue.column || 0), new vscode.Position(Math.max(0, (issue.endLine || issue.line) - 1), issue.endColumn || Number.MAX_SAFE_INTEGER));
            const severity = this.mapSeverity(issue.severity);
            const diagnostic = new vscode.Diagnostic(range, issue.message, severity);
            diagnostic.source = issue.validator;
            diagnostic.code = issue.ruleId;
            if (issue.suggestedFix) {
                const fixDesc = issue.suggestedFix.description || 'Apply fix';
                diagnostic.relatedInformation = [
                    new vscode.DiagnosticRelatedInformation(new vscode.Location(vscodeUri, range), `Fix: ${fixDesc.substring(0, 100)}`)
                ];
            }
            diagnostics.push(diagnostic);
        }
        this.diagnosticCollection.set(vscodeUri, diagnostics);
    }
    /**
     * Map severity to VS Code diagnostic severity
     */
    mapSeverity(severity) {
        switch (severity?.toLowerCase()) {
            case 'critical':
            case 'error':
                return vscode.DiagnosticSeverity.Error;
            case 'major':
            case 'warning':
                return vscode.DiagnosticSeverity.Warning;
            case 'minor':
                return vscode.DiagnosticSeverity.Information;
            case 'info':
            case 'hint':
                return vscode.DiagnosticSeverity.Hint;
            default:
                return vscode.DiagnosticSeverity.Information;
        }
    }
    /**
     * Clear cache for a specific file or all files
     */
    clearCache(uri) {
        if (uri) {
            const key = uri.toString();
            this.snapshots.delete(key);
            this.resultsCache.delete(key);
            // Also clear from disk
            this.saveDiskCache();
            this.saveSnapshots();
            console.log(`[ClineIncremental] Cleared cache for ${key}`);
        }
        else {
            this.snapshots.clear();
            this.resultsCache.clear();
            // Clear disk files too
            if (this.context) {
                try {
                    if (fs.existsSync(this.indexFile)) {
                        fs.unlinkSync(this.indexFile);
                    }
                    const snapshotFile = path.join(this.diskCacheDir, 'snapshots.json');
                    if (fs.existsSync(snapshotFile)) {
                        fs.unlinkSync(snapshotFile);
                    }
                }
                catch (e) {
                    console.error('[ClineIncremental] Failed to clear disk cache:', e);
                }
            }
            console.log('[ClineIncremental] Cleared all caches (memory and disk)');
        }
    }
    /**
     * Get cache statistics
     */
    getStats() {
        let oldestCache = Date.now();
        for (const [, entry] of this.resultsCache) {
            if (entry.validatedAt < oldestCache) {
                oldestCache = entry.validatedAt;
            }
        }
        return {
            snapshots: this.snapshots.size,
            cachedResults: this.resultsCache.size,
            oldestCache: this.resultsCache.size > 0 ? oldestCache : 0
        };
    }
    /**
     * Force full validation on next run (useful for manual refresh)
     */
    invalidate(uri) {
        const key = uri.toString();
        this.resultsCache.delete(key);
        console.log(`[ClineIncremental] Invalidated cache for ${key}`);
    }
}
exports.ClineIncrementalValidator = ClineIncrementalValidator;
exports.default = ClineIncrementalValidator;
//# sourceMappingURL=ClineIncrementalValidator.js.map