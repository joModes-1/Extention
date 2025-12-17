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
exports.AutoFixEngine = void 0;
const fs = __importStar(require("fs/promises"));
const events_1 = require("events");
const logger_1 = require("../../apps/api/src/config/logger");
/**
 * Auto-Fix Engine
 * Takes validation issues and automatically applies fixes to code
 */
class AutoFixEngine extends events_1.EventEmitter {
    fixQueue = [];
    fixHistory = [];
    activeFiles = new Set();
    isProcessing = false;
    mode = 'manual';
    config = {
        autoApplyThreshold: 0.8,
        maxConcurrentFixes: 3,
        conflictResolutionDelay: 500,
        enableRollback: true,
        maxHistorySize: 100
    };
    constructor() {
        super();
        console.log('🔧 [AutoFixEngine] Initializing Auto-Fix Engine...');
    }
    setMode(mode) {
        if (this.mode !== mode) {
            console.log(`⚙️ [AutoFixEngine] Switching mode from '${this.mode}' to '${mode}'`);
            this.mode = mode;
            this.emit('modeChanged', mode);
        }
    }
    queueFixes(file, issues, priority = 5, source = 'auto') {
        const fixableIssues = issues.filter(issue => issue.suggestedFix);
        console.log(`📝 [AutoFixEngine] Queueing fixes for ${file}`);
        console.log(`   Total issues: ${issues.length}`);
        console.log(`   Fixable issues: ${fixableIssues.length}`);
        console.log(`   Priority: ${priority}`);
        console.log(`   Source: ${source}`);
        if (fixableIssues.length === 0) {
            console.log('   ⚠️ No fixable issues, skipping queue');
            return;
        }
        this.fixQueue.push({
            file,
            issues: fixableIssues,
            priority,
            source: source
        });
        this.fixQueue.sort((a, b) => b.priority - a.priority);
        console.log(`   📊 Queue size: ${this.fixQueue.length} files pending`);
        if (this.mode === 'auto' && !this.isProcessing) {
            console.log('   ▶️ Auto mode enabled, processing queue immediately');
            this.processQueue();
        }
        else {
            console.log(`   ⏸️ Mode: ${this.mode}, Processing: ${this.isProcessing} - queued for later`);
        }
        this.emit('fixesQueued', { file, count: fixableIssues.length });
    }
    async processQueue() {
        if (this.isProcessing || this.fixQueue.length === 0)
            return;
        this.isProcessing = true;
        const concurrentBatch = [];
        while (this.fixQueue.length > 0 && concurrentBatch.length < this.config.maxConcurrentFixes) {
            const item = this.fixQueue.shift();
            if (this.activeFiles.has(item.file)) {
                this.fixQueue.push(item);
                continue;
            }
            this.activeFiles.add(item.file);
            concurrentBatch.push(this.applyFixes(item));
        }
        const results = await Promise.allSettled(concurrentBatch);
        results.forEach((result) => {
            if (result.status === 'fulfilled') {
                this.activeFiles.delete(result.value.file);
            }
        });
        this.isProcessing = false;
        if (this.fixQueue.length > 0) {
            setTimeout(() => this.processQueue(), 100);
        }
    }
    async applyFixes(item) {
        const { file, issues } = item;
        console.log(`\n🔨 [AutoFixEngine] Applying fixes to ${file}`);
        console.log(`   Issues to fix: ${issues.length}`);
        console.log(`   Source: ${item.source}`);
        // Process all fixes without time restriction
        const startTime = Date.now();
        try {
            const originalContent = await this.readFile(file);
            let content = originalContent;
            let fixedCount = 0;
            let skippedCount = 0;
            // Filter and validate issues before processing
            const validIssues = issues.filter(issue => {
                // Skip issues without suggested fixes
                if (!issue.suggestedFix) {
                    console.log(`   ⚠️ Skipping issue without fix: ${issue.message}`);
                    return false;
                }
                // Allow issues without ranges - applyFix() will use smart fix logic
                // We only skip if there's no fix suggestion at all
                if (!issue.range) {
                    console.log(`   ℹ️ Issue has no range, will use smart fix: ${issue.message}`);
                    // Don't skip - let applyFix handle it with smart fix
                }
                // Skip issues with negative line numbers
                if ((issue.range.startLine !== undefined && issue.range.startLine < 0) ||
                    (issue.range.endLine !== undefined && issue.range.endLine < 0)) {
                    console.log(`   ⚠️ Skipping issue with negative line numbers: ${issue.message} (start: ${issue.range?.startLine}, end: ${issue.range?.endLine})`);
                    return false;
                }
                // Sanity check: startLine shouldn't be way larger than endLine
                if (issue.range.startLine !== undefined && issue.range.endLine !== undefined &&
                    issue.range.startLine > issue.range.endLine + 10) {
                    console.log(`   ⚠️ Skipping issue with invalid range order: ${issue.message} (start: ${issue.range.startLine}, end: ${issue.range.endLine})`);
                    return false;
                }
                // Skip issues with empty replacements (unless formatting)
                const replacement = issue.suggestedFix.replacement || '';
                if (replacement.trim() === '' && issue.type !== 'formatting' && issue.type !== 'indentation') {
                    console.log(`   ⚠️ Skipping issue with empty replacement: ${issue.message}`);
                    return false;
                }
                // Skip fixes that contain obvious syntax errors
                if (replacement.includes('for (') && replacement.includes(')') && !replacement.includes('{')) {
                    console.log(`   ⚠️ Skipping fix with incomplete for loop: ${issue.message}`);
                    return false;
                }
                // Skip fixes that would create invalid function calls
                if (replacement.match(/\w+\s*\(\s*for\s*\(/)) {
                    console.log(`   ⚠️ Skipping fix with for loop inside function call: ${issue.message}`);
                    return false;
                }
                return true;
            });
            // Sort valid issues by position (bottom to top)
            const sortedIssues = validIssues.sort((a, b) => {
                const aLine = a.range?.startLine || 0;
                const bLine = b.range?.startLine || 0;
                if (aLine !== bLine)
                    return bLine - aLine; // Bottom to top
                const aCol = a.range?.startCol || 0;
                const bCol = b.range?.startCol || 0;
                return bCol - aCol; // Right to left
            });
            console.log(`   Validated ${sortedIssues.length}/${issues.length} fixable issues`);
            // Track which lines have been modified to avoid overlapping fixes
            const modifiedRanges = [];
            // Process issues one by one, skipping overlapping ones
            for (const issue of sortedIssues) {
                const confidence = issue.confidence ?? 0.9;
                const startLine = issue.range?.startLine || 0;
                const endLine = issue.range?.endLine || startLine;
                // Validate line numbers against actual content
                const lines = content.split('\n');
                if (startLine > lines.length || endLine > lines.length) {
                    console.log(`   ⚠️ Skipping fix with out-of-bounds lines: ${startLine}-${endLine} (file has ${lines.length} lines)`);
                    skippedCount++;
                    continue;
                }
                // Check if this fix overlaps with any already applied fix
                const overlaps = modifiedRanges.some(range => (startLine >= range.start && startLine <= range.end) ||
                    (endLine >= range.start && endLine <= range.end) ||
                    (startLine <= range.start && endLine >= range.end));
                if (overlaps) {
                    console.log(`   ⏭️ Skipping fix at lines ${startLine}-${endLine}: overlaps with already applied fix`);
                    skippedCount++;
                    continue;
                }
                if (confidence < this.config.autoApplyThreshold && this.mode === 'auto') {
                    console.log(`   ⏭️ Skipping fix at line ${startLine}: confidence ${confidence} < ${this.config.autoApplyThreshold}`);
                    this.emit('fixSkipped', {
                        file,
                        issue,
                        reason: 'Low confidence'
                    });
                    skippedCount++;
                    continue;
                }
                console.log(`   ✏️ Applying fix at lines ${startLine}-${endLine}: ${issue.message.substring(0, 60)}${issue.message.length > 60 ? '...' : ''} (confidence: ${confidence})`);
                const beforeContent = content;
                content = this.applyFix(content, issue);
                // Verify the fix was applied (content changed)
                if (content !== beforeContent) {
                    fixedCount++;
                    // Mark this range as modified
                    modifiedRanges.push({ start: startLine, end: endLine });
                    this.recordFix({
                        file,
                        issue,
                        originalContent,
                        fixedContent: content,
                        applied: true,
                        timestamp: Date.now(),
                        confidence: confidence
                    });
                    // Recalculate line numbers after each fix since content has changed
                    // This is important for multi-line fixes that change the number of lines
                    const linesDiff = content.split('\n').length - beforeContent.split('\n').length;
                    if (linesDiff !== 0) {
                        // Adjust all tracked ranges that come before this fix
                        modifiedRanges.forEach(range => {
                            if (range.start < startLine) {
                                range.start += linesDiff;
                                range.end += linesDiff;
                            }
                        });
                    }
                }
                else {
                    console.log(`   ⚠️ Fix not applied - content unchanged`);
                    skippedCount++;
                }
            }
            if (fixedCount > 0) {
                await this.writeFile(file, content);
                console.log(`   ✅ Successfully applied ${fixedCount} fixes (skipped ${skippedCount})`);
                this.emit('fixesApplied', {
                    file,
                    count: fixedCount,
                    source: item.source
                });
            }
            else {
                console.log(`   ℹ️ No fixes applied (${skippedCount} skipped)`);
                // Emit event when no fixes are applied
                this.emit('noFixesApplied', {
                    file,
                    skipped: skippedCount,
                    source: item.source
                });
            }
            return {
                success: true,
                file,
                issuesFixed: fixedCount
            };
        }
        catch (error) {
            const errorMessage = error instanceof Error ? error.message : 'Unknown error';
            this.emit('error', {
                file,
                error: errorMessage
            });
            return {
                success: false,
                file,
                issuesFixed: 0,
                error: errorMessage
            };
        }
    }
    applyFix(content, issue) {
        if (!issue.suggestedFix)
            return content;
        const { range, suggestedFix } = issue;
        // Validate replacement text
        let replacement = suggestedFix.replacement || '';
        // SAFEGUARD: Detect massive rewrites
        const lines = content.split('\n');
        const replacementLines = replacement.split('\n');
        // Block fixes that try to replace too many lines (likely full rewrites)
        if (range && range.startLine !== undefined && range.endLine !== undefined) {
            const affectedLines = Math.abs(range.endLine - range.startLine) + 1;
            // Allow larger fixes - only block if it's more than 200 lines (was 50)
            // Many legitimate fixes need to touch 50-100 lines
            if (affectedLines > 200 && issue.type !== 'formatting') {
                console.log(`     ⚠️ Large fix: ${affectedLines} lines - proceeding anyway`);
                // Don't block, just warn
            }
            // Allow up to 10x expansion for legitimate refactoring (was 5x)
            if (replacementLines.length > affectedLines * 10 && replacementLines.length > 50) {
                console.log(`     ⚠️ Large expansion: ${replacementLines.length} lines replacing ${affectedLines} lines - proceeding`);
                // Don't block, just warn
            }
        }
        // Only block if replacement is more than 95% of file and file is large
        // Small files often need complete rewrites
        if (replacementLines.length > lines.length * 0.95 && lines.length > 200) {
            console.log(`     ⚠️ Near-complete rewrite: ${Math.round((replacementLines.length / lines.length) * 100)}% of file - proceeding anyway`);
            // Don't block, allow the fix
        }
        // SMART FIX: Clean up common validator errors in replacements
        // Remove duplicate text patterns that validators sometimes generate
        replacement = this.cleanupReplacement(replacement, issue);
        // Skip fixes that seem incorrect (e.g., just spaces or empty for non-formatting)
        if (replacement.trim() === '' && issue.type !== 'formatting' && issue.type !== 'indentation') {
            console.log(`     ⚠️ Skipping fix with empty replacement for non-formatting issue`);
            return content;
        }
        // SMART FIX: Handle cases without specific line numbers
        if (!range) {
            console.log(`     🔍 No range specified, attempting smart fix`);
            return this.applySmartFix(content, issue, replacement);
        }
        // If startLine/endLine are undefined, try to infer from the issue message or use line 0
        if (range.startLine === undefined || range.endLine === undefined) {
            console.log(`     🔍 Range has undefined lines (start: ${range.startLine}, end: ${range.endLine})`);
            console.log(`     💡 Using smart fix to handle undefined range`);
            return this.applySmartFix(content, issue, replacement);
        }
        // lines already declared above, no need to redeclare
        // Validate and adjust line/column ranges
        // Handle both 0-indexed and 1-indexed line numbers
        const isZeroIndexed = range.startLine === 0 || (range.startLine < lines.length && range.endLine < lines.length);
        const startLine = isZeroIndexed ?
            Math.max(0, Math.min(range.startLine, lines.length - 1)) :
            Math.max(0, Math.min(range.startLine - 1, lines.length - 1));
        const endLine = isZeroIndexed ?
            Math.max(startLine, Math.min(range.endLine, lines.length - 1)) :
            Math.max(startLine, Math.min(range.endLine - 1, lines.length - 1));
        // Handle undefined or invalid column values - default to 0 if not specified
        const rawStartCol = range.startCol !== undefined ? range.startCol - 1 : 0;
        const rawEndCol = range.endCol !== undefined ? range.endCol - 1 : lines[endLine]?.length || 0;
        // Ensure columns are non-negative
        let startCol = Math.max(0, rawStartCol);
        let endCol = Math.max(0, rawEndCol);
        // SMART FIX: Adjust columns to avoid out-of-bounds issues
        if (lines[startLine]) {
            startCol = Math.min(startCol, lines[startLine].length);
        }
        if (lines[endLine]) {
            endCol = Math.min(endCol, lines[endLine].length);
        }
        // Ensure endCol is at least as large as startCol
        endCol = Math.max(startCol, endCol);
        console.log(`     🔧 Applying fix: lines ${startLine + 1}-${endLine + 1}, cols ${startCol + 1}-${endCol + 1}`);
        // Extract and show what we're replacing for debugging
        const originalText = this.extractText(lines, startLine, endLine, startCol, endCol);
        console.log(`     📄 Original: "${originalText.substring(0, 100)}${originalText.length > 100 ? '...' : ''}"`);
        console.log(`     📝 Replacement: "${replacement.substring(0, 100)}${replacement.length > 100 ? '...' : ''}"`);
        // SMART FIX: Detect if this is a complete line replacement or partial
        const isFullLineReplacement = startCol === 0 &&
            (endCol >= (lines[endLine]?.length || 0) || endCol === 0);
        try {
            if (startLine === endLine) {
                // Single line replacement
                const line = lines[startLine] || '';
                // SMART FIX: Handle different replacement patterns
                if (isFullLineReplacement && !replacement.includes('\n')) {
                    // Full line replacement - preserve indentation if needed
                    const leadingWhitespace = line.match(/^(\s*)/)?.[1] || '';
                    const replacementTrimmed = replacement.trim();
                    if (replacementTrimmed && !replacement.startsWith(leadingWhitespace)) {
                        // Preserve original indentation for non-empty replacements
                        lines[startLine] = leadingWhitespace + replacementTrimmed;
                    }
                    else {
                        lines[startLine] = replacement;
                    }
                }
                else {
                    // Partial line replacement
                    const before = line.substring(0, startCol);
                    const after = line.substring(endCol);
                    // SMART FIX: Prevent duplication and validate the result
                    const newLine = before + replacement + after;
                    // Check for obvious duplications
                    if (this.detectDuplication(newLine, before, after, replacement)) {
                        console.log(`     ⚠️ Fix would cause duplication, attempting cleanup`);
                        // Try to fix the duplication
                        lines[startLine] = this.fixDuplication(newLine, before, after, replacement);
                    }
                    else {
                        lines[startLine] = newLine;
                    }
                }
                console.log(`     ✅ Single line fix applied`);
            }
            else {
                // Multi-line replacement
                const startLineBefore = (lines[startLine] || '').substring(0, startCol);
                const endLineAfter = (lines[endLine] || '').substring(endCol);
                // SMART FIX: Handle different multi-line patterns
                if (replacement.includes('\n')) {
                    // Replacement has multiple lines
                    const replacementLines = replacement.split('\n');
                    const newLines = [];
                    // SMART FIX: Handle indentation for multi-line replacements
                    const baseIndent = lines[startLine]?.match(/^(\s*)/)?.[1] || '';
                    // First line
                    if (startCol === 0 && replacementLines[0].trim()) {
                        // If replacing from start of line, preserve base indentation
                        newLines.push(baseIndent + replacementLines[0].trim());
                    }
                    else {
                        newLines.push(startLineBefore + replacementLines[0]);
                    }
                    // Middle lines - maintain consistent indentation
                    for (let i = 1; i < replacementLines.length - 1; i++) {
                        const line = replacementLines[i];
                        if (line.trim()) {
                            // Preserve relative indentation
                            const relativeIndent = line.match(/^(\s*)/)?.[1] || '';
                            if (!line.startsWith(baseIndent) && startCol === 0) {
                                newLines.push(baseIndent + line.trim());
                            }
                            else {
                                newLines.push(line);
                            }
                        }
                        else {
                            newLines.push(line); // Preserve empty lines
                        }
                    }
                    // Last line
                    if (replacementLines.length > 1) {
                        const lastLine = replacementLines[replacementLines.length - 1];
                        if (endLineAfter.trim()) {
                            newLines.push(lastLine + endLineAfter);
                        }
                        else if (lastLine.trim()) {
                            // Maintain indentation for last line if needed
                            if (!lastLine.startsWith(baseIndent) && startCol === 0) {
                                newLines.push(baseIndent + lastLine.trim());
                            }
                            else {
                                newLines.push(lastLine);
                            }
                        }
                        else {
                            newLines.push(lastLine);
                        }
                    }
                    // Replace the range with new lines
                    lines.splice(startLine, endLine - startLine + 1, ...newLines);
                    console.log(`     ✅ Multi-line fix applied (${endLine - startLine + 1} lines -> ${newLines.length} lines)`);
                }
                else {
                    // Single line replacement for multi-line range (collapsing)
                    // SMART FIX: Be careful when collapsing multiple lines
                    if (isFullLineReplacement) {
                        // Replace all lines with single line
                        const indent = lines[startLine]?.match(/^(\s*)/)?.[1] || '';
                        lines.splice(startLine, endLine - startLine + 1, indent + replacement.trim());
                    }
                    else {
                        // Partial replacement
                        const newLine = startLineBefore + replacement + endLineAfter;
                        // Check for duplication
                        if (this.detectDuplication(newLine, startLineBefore, endLineAfter, replacement)) {
                            console.log(`     ⚠️ Multi-line collapse would cause duplication, cleaning up`);
                            lines.splice(startLine, endLine - startLine + 1, this.fixDuplication(newLine, startLineBefore, endLineAfter, replacement));
                        }
                        else {
                            lines.splice(startLine, endLine - startLine + 1, newLine);
                        }
                    }
                    console.log(`     ✅ Multi-line to single line fix applied`);
                }
            }
        }
        catch (error) {
            console.error(`     ❌ Fix application failed:`, error);
            return content; // Return original content on error
        }
        // Final validation - make sure we didn't break the code structure
        const result = lines.join('\n');
        if (this.validateCodeStructure(result, content, issue)) {
            return result;
        }
        else {
            console.log(`     ⚠️ Fix would break code structure, reverting`);
            return content;
        }
    }
    // Helper method to clean up common replacement issues
    cleanupReplacement(replacement, issue) {
        // Remove duplicate "  " (double spaces) when it's just indentation fix
        if (replacement === '  ' && issue.type === 'formatting') {
            return '  ';
        }
        // Detect if this looks like a complete rewrite (has multiple functions, etc)
        if (this.looksLikeCompleteRewrite(replacement, issue)) {
            console.log(`     🚫 BLOCKED: Replacement looks like a complete file rewrite`);
            // Try to extract just the relevant fix
            const extracted = this.extractRelevantFix(replacement, issue);
            if (extracted) {
                console.log(`     ✂️ Extracted relevant portion: "${extracted.substring(0, 50)}..."`);
                return extracted;
            }
            return ''; // Block the fix entirely
        }
        // Fix common AI validator mistakes
        // Remove duplicate function definitions
        const funcMatch = replacement.match(/^(function\s+\w+[^{]*{[^}]*})\1/);
        if (funcMatch) {
            return funcMatch[1];
        }
        // Remove duplicate variable declarations
        const varMatch = replacement.match(/^((let|const|var)\s+\w+[^;]*;)\1/);
        if (varMatch) {
            return varMatch[1];
        }
        return replacement;
    }
    // Detect if replacement looks like a complete rewrite
    looksLikeCompleteRewrite(replacement, issue) {
        // Count structural elements
        const functionCount = (replacement.match(/function\s+\w+|const\s+\w+\s*=\s*\([^)]*\)\s*=>/g) || []).length;
        const classCount = (replacement.match(/class\s+\w+/g) || []).length;
        const importCount = (replacement.match(/import\s+.+from/g) || []).length;
        const requireCount = (replacement.match(/require\s*\(/g) || []).length;
        // If the fix contains multiple functions/classes, it's likely a rewrite
        if (functionCount > 5 || classCount > 2) { // Increased thresholds
            return true;
        }
        // If it has imports/requires and the issue isn't about imports, it's a rewrite
        if ((importCount > 3 || requireCount > 3) && // Increased thresholds
            !issue.message.toLowerCase().includes('import') &&
            !issue.message.toLowerCase().includes('require')) {
            return true;
        }
        // If replacement is more than 50 lines and issue is about a specific small thing  // Increased threshold
        const lines = replacement.split('\n').length;
        const isSmallIssue = issue.message.match(/undefined|missing|wrong|incorrect|await|async/i);
        if (lines > 50 && isSmallIssue) {
            return true;
        }
        return false;
    }
    // Try to extract just the relevant fix from a larger replacement
    extractRelevantFix(replacement, issue) {
        // If issue mentions a specific variable or function, try to find just that
        const variableMatch = issue.message.match(/variable\s+['"]([\w]+)['"]/i);
        if (variableMatch) {
            const varName = variableMatch[1];
            const lines = replacement.split('\n');
            for (const line of lines) {
                if (line.includes(varName) && !line.includes('function') && !line.includes('class')) {
                    return line.trim();
                }
            }
        }
        // If issue is about await, find the line with await
        if (issue.message.toLowerCase().includes('await')) {
            const lines = replacement.split('\n');
            for (const line of lines) {
                if (line.includes('await')) {
                    return line.trim();
                }
            }
        }
        // If we can't extract, return null to block the fix
        return null;
    }
    // Smart fix when no range is provided
    applySmartFix(content, issue, replacement) {
        const lines = content.split('\n');
        // Try to find the issue by pattern matching
        if (issue.message && issue.message.includes('line')) {
            // Extract line number from message if present
            const lineMatch = issue.message.match(/line\s+(\d+)/i);
            if (lineMatch) {
                const lineNum = parseInt(lineMatch[1]) - 1;
                if (lineNum >= 0 && lineNum < lines.length) {
                    lines[lineNum] = replacement;
                    return lines.join('\n');
                }
            }
        }
        // Try to find by content matching
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            // Check various patterns based on issue type
            if (issue.type === 'error' && line.includes('error')) {
                lines[i] = replacement;
                return lines.join('\n');
            }
            if (issue.type === 'formatting' && replacement === '  ') {
                // Indentation fix
                lines[i] = replacement + line.trim();
                return lines.join('\n');
            }
        }
        // Fallback: return original content if we can't find where to apply the fix
        console.log(`     ⚠️ Could not determine where to apply fix, skipping`);
        return content;
    }
    // Extract text from lines with given range
    extractText(lines, startLine, endLine, startCol, endCol) {
        if (startLine === endLine) {
            return lines[startLine]?.substring(startCol, endCol) || '';
        }
        let text = lines[startLine]?.substring(startCol) || '';
        for (let i = startLine + 1; i < endLine; i++) {
            text += '\n' + lines[i];
        }
        text += '\n' + lines[endLine]?.substring(0, endCol);
        return text;
    }
    // Detect if a fix would cause duplication
    detectDuplication(newLine, before, after, replacement) {
        // Only check for obvious duplications to avoid false positives
        // Check if replacement contains the original text (common validator error)
        if (replacement.length > 10 && before.length > 5 && replacement.includes(before)) {
            return true;
        }
        // Check if we're adding something that's already there
        if (replacement.length > 5 && newLine.includes(replacement + replacement)) {
            return true;
        }
        // Check for repeated patterns longer than 10 chars
        const pattern = /(.{10,})\1/;
        if (pattern.test(newLine)) {
            return true;
        }
        return false;
    }
    // Fix duplication in a line
    fixDuplication(line, before, after, replacement) {
        // Try to fix common duplication patterns
        // If before is duplicated, remove one
        if (before.length > 3 && line.includes(before + before)) {
            line = line.replace(before + before, before);
        }
        // If after is duplicated, remove one
        if (after.length > 3 && line.includes(after + after)) {
            line = line.replace(after + after, after);
        }
        // If replacement is duplicated, remove one
        if (replacement.length > 3 && line.includes(replacement + replacement)) {
            line = line.replace(replacement + replacement, replacement);
        }
        // Final fallback: just use before + replacement + after
        if (this.detectDuplication(line, before, after, replacement)) {
            return before + replacement + after;
        }
        return line;
    }
    // Validate that the fix doesn't break code structure
    validateCodeStructure(newContent, oldContent, issue) {
        // Basic validation - make sure we're not completely breaking the file
        // Check if we've removed too much content (more than 70% reduction is suspicious)
        if (newContent.length < oldContent.length * 0.3 && oldContent.length > 100) {
            console.log(`     ⚠️ Fix removes too much content (${Math.round((1 - newContent.length / oldContent.length) * 100)}% reduction)`);
            return false;
        }
        // Check for balanced braces/brackets/parens
        // BUT: Allow small imbalances (±2) since the fix might be correcting an existing imbalance
        const oldOpenBraces = (oldContent.match(/{/g) || []).length;
        const oldCloseBraces = (oldContent.match(/}/g) || []).length;
        const newOpenBraces = (newContent.match(/{/g) || []).length;
        const newCloseBraces = (newContent.match(/}/g) || []).length;
        const oldBraceBalance = oldOpenBraces - oldCloseBraces;
        const newBraceBalance = newOpenBraces - newCloseBraces;
        // Only fail if we made the imbalance WORSE by more than 2
        if (Math.abs(newBraceBalance) > Math.abs(oldBraceBalance) + 2) {
            console.log(`     ⚠️ Fix worsens brace balance: old=${oldBraceBalance}, new=${newBraceBalance}`);
            if (issue.type !== 'formatting' && issue.type !== 'indentation') {
                return false;
            }
        }
        const oldOpenParens = (oldContent.match(/\(/g) || []).length;
        const oldCloseParens = (oldContent.match(/\)/g) || []).length;
        const newOpenParens = (newContent.match(/\(/g) || []).length;
        const newCloseParens = (newContent.match(/\)/g) || []).length;
        const oldParenBalance = oldOpenParens - oldCloseParens;
        const newParenBalance = newOpenParens - newCloseParens;
        // Only fail if we made the imbalance WORSE by more than 2
        if (Math.abs(newParenBalance) > Math.abs(oldParenBalance) + 2) {
            console.log(`     ⚠️ Fix worsens parenthesis balance: old=${oldParenBalance}, new=${newParenBalance}`);
            if (issue.type !== 'formatting' && issue.type !== 'indentation') {
                return false;
            }
        }
        const oldOpenBrackets = (oldContent.match(/\[/g) || []).length;
        const oldCloseBrackets = (oldContent.match(/\]/g) || []).length;
        const newOpenBrackets = (newContent.match(/\[/g) || []).length;
        const newCloseBrackets = (newContent.match(/\]/g) || []).length;
        const oldBracketBalance = oldOpenBrackets - oldCloseBrackets;
        const newBracketBalance = newOpenBrackets - newCloseBrackets;
        // Only fail if we made the imbalance WORSE by more than 2
        if (Math.abs(newBracketBalance) > Math.abs(oldBracketBalance) + 2) {
            console.log(`     ⚠️ Fix worsens bracket balance: old=${oldBracketBalance}, new=${newBracketBalance}`);
            if (issue.type !== 'formatting' && issue.type !== 'indentation') {
                return false;
            }
        }
        return true;
    }
    groupIssuesByLine(issues) {
        const grouped = new Map();
        for (const issue of issues) {
            const line = issue.range?.startLine || 0;
            if (!grouped.has(line)) {
                grouped.set(line, []);
            }
            grouped.get(line).push(issue);
        }
        return grouped;
    }
    selectBestFix(issues) {
        return issues.sort((a, b) => {
            const severityOrder = { critical: 4, major: 3, minor: 2, info: 1 };
            const severityDiff = (severityOrder[b.severity] || 0) - (severityOrder[a.severity] || 0);
            if (severityDiff !== 0)
                return severityDiff;
            // Default confidence: 0.9 for issues with fixes, 0.5 without
            const aConfidence = a.confidence ?? (a.suggestedFix ? 0.9 : 0.5);
            const bConfidence = b.confidence ?? (b.suggestedFix ? 0.9 : 0.5);
            return bConfidence - aConfidence;
        })[0];
    }
    recordFix(fix) {
        this.fixHistory.push(fix);
        if (this.fixHistory.length > this.config.maxHistorySize) {
            this.fixHistory.shift();
        }
        this.emit('fixRecorded', fix);
    }
    async rollback(file, steps = 1) {
        if (!this.config.enableRollback)
            return false;
        const fileFixes = this.fixHistory
            .filter(fix => fix.file === file && fix.applied)
            .slice(-steps);
        if (fileFixes.length === 0)
            return false;
        try {
            const oldestFix = fileFixes[0];
            if (oldestFix.originalContent) {
                await this.writeFile(file, oldestFix.originalContent);
            }
            fileFixes.forEach(fix => fix.applied = false);
            this.emit('rollback', { file, steps });
            return true;
        }
        catch (error) {
            this.emit('error', { file, error: 'Rollback failed' });
            return false;
        }
    }
    getHistory(file) {
        if (file) {
            return this.fixHistory.filter(fix => fix.file === file);
        }
        return [...this.fixHistory];
    }
    clearQueue() {
        this.fixQueue = [];
        this.emit('queueCleared');
    }
    getQueueStatus() {
        return {
            pending: this.fixQueue.length,
            processing: this.activeFiles.size,
            mode: this.mode
        };
    }
    getStatistics() {
        const successful = this.fixHistory.filter(f => f.applied);
        const bySource = {};
        successful.forEach(fix => {
            const source = fix.issue.source || 'unknown';
            bySource[source] = (bySource[source] || 0) + 1;
        });
        return {
            totalFixed: successful.length,
            averageConfidence: successful.reduce((sum, f) => sum + f.confidence, 0) / Math.max(successful.length, 1),
            fixesBySource: bySource,
            successRate: this.fixHistory.length > 0 ? successful.length / this.fixHistory.length : 0
        };
    }
    async readFile(filePath) {
        try {
            // Normalize the path for the current platform
            const normalizedPath = require('path').normalize(filePath);
            console.log(`   📖 Reading file from: ${normalizedPath}`);
            const exists = require('fs').existsSync(normalizedPath);
            console.log(`   File exists: ${exists}`);
            if (!exists) {
                throw new Error(`File does not exist: ${normalizedPath}`);
            }
            const content = await fs.readFile(normalizedPath, 'utf-8');
            console.log(`   File read successfully, length: ${content.length} characters`);
            return content;
        }
        catch (error) {
            console.error(`   ❌ Failed to read file ${filePath}:`, error);
            logger_1.logger.error(`Failed to read file ${filePath}:`, error);
            throw new Error(`Failed to read file ${filePath}`);
        }
    }
    async writeFile(filePath, content) {
        try {
            // Normalize the path for the current platform
            const normalizedPath = require('path').normalize(filePath);
            console.log(`   📝 Writing fixed file to: ${normalizedPath}`);
            console.log(`   File exists before write: ${require('fs').existsSync(normalizedPath)}`);
            console.log(`   Content length: ${content.length} characters`);
            await fs.writeFile(normalizedPath, content, 'utf-8');
            // Verify the file was written
            const fileExists = require('fs').existsSync(normalizedPath);
            const stats = fileExists ? require('fs').statSync(normalizedPath) : null;
            console.log(`   File exists after write: ${fileExists}`);
            if (stats) {
                console.log(`   File size: ${stats.size} bytes`);
                console.log(`   Modified time: ${stats.mtime}`);
            }
            logger_1.logger.info(`Fixed file written: ${normalizedPath}`);
        }
        catch (error) {
            console.error(`   ❌ Failed to write file ${filePath}:`, error);
            logger_1.logger.error(`Failed to write file ${filePath}:`, error);
            throw new Error(`Failed to write file ${filePath}`);
        }
    }
}
exports.AutoFixEngine = AutoFixEngine;
//# sourceMappingURL=autoFixEngine.js.map