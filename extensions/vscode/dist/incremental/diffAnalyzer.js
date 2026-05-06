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
exports.DiffAnalyzer = void 0;
const diff = __importStar(require("diff"));
/**
 * Analyzes differences between original and new content
 * Returns only the changed lines and their positions
 */
class DiffAnalyzer {
    splitChangeLines(value) {
        if (!value)
            return [];
        const lines = value.split('\n');
        if (lines.length > 0 && lines[lines.length - 1] === '') {
            lines.pop();
        }
        return lines;
    }
    /**
     * Compute incremental changes between original and new content
     */
    computeDiff(input) {
        const { originalContent, newContent } = input;
        // Compute unified diff
        const changes = diff.diffLines(originalContent, newContent);
        const result = {
            added: [],
            removed: [],
            modified: []
        };
        const affectedRanges = [];
        let currentLineOriginal = 1;
        let currentLineNew = 1;
        for (const change of changes) {
            if (change.added) {
                // Lines added in new content
                const addedLines = this.splitChangeLines(change.value);
                const addedCount = addedLines.length;
                if (addedCount === 0) {
                    continue;
                }
                const startLine = currentLineNew;
                const endLine = currentLineNew + addedCount - 1;
                for (let i = 0; i < addedCount; i++) {
                    result.added.push({
                        lineNumber: currentLineNew + i,
                        content: addedLines[i]
                    });
                }
                affectedRanges.push({
                    startLine,
                    endLine,
                    type: 'added'
                });
                currentLineNew += addedCount;
            }
            else if (change.removed) {
                // Lines removed from original content
                const removedLines = this.splitChangeLines(change.value);
                const removedCount = removedLines.length;
                if (removedCount === 0) {
                    continue;
                }
                const startLine = currentLineOriginal;
                const endLine = currentLineOriginal + removedCount - 1;
                for (let i = 0; i < removedCount; i++) {
                    result.removed.push({
                        lineNumber: currentLineOriginal + i,
                        content: removedLines[i]
                    });
                }
                // Use original file positions for removed lines - marks where lines were removed from
                // startLine <= endLine ensures valid range
                affectedRanges.push({
                    startLine: currentLineOriginal,
                    endLine: Math.max(currentLineOriginal, currentLineOriginal + removedCount - 1),
                    type: 'removed'
                });
                currentLineOriginal += removedCount;
            }
            else {
                // Unchanged lines
                const unchangedCount = this.splitChangeLines(change.value).length;
                currentLineOriginal += unchangedCount;
                currentLineNew += unchangedCount;
            }
        }
        // Detect modified lines (removed followed by added at same position)
        this.detectModifiedLines(result, affectedRanges);
        return {
            changes: result,
            affectedRanges: this.mergeOverlappingRanges(affectedRanges)
        };
    }
    /**
     * Detect modified lines by finding removed/added pairs at same positions
     */
    detectModifiedLines(result, ranges) {
        const modifiedLines = [];
        const modifiedRanges = [];
        // Find consecutive removed/added pairs
        for (let i = 0; i < ranges.length - 1; i++) {
            const current = ranges[i];
            const next = ranges[i + 1];
            if (current.type === 'removed' && next.type === 'added' &&
                Math.abs(current.startLine - next.startLine) <= 1) {
                // This is a modification
                const addedLines = result.added.filter(a => a.lineNumber >= next.startLine && a.lineNumber <= next.endLine);
                // Mark as modified
                for (const addedLine of addedLines) {
                    modifiedLines.push({
                        ...addedLine,
                        originalLineNumber: current.startLine
                    });
                }
                modifiedRanges.push({
                    startLine: next.startLine,
                    endLine: next.endLine,
                    type: 'modified'
                });
                // Remove from added/removed arrays
                result.added = result.added.filter(a => a.lineNumber < next.startLine || a.lineNumber > next.endLine);
                result.removed = result.removed.filter(r => r.lineNumber < current.startLine || r.lineNumber > current.endLine);
                // Remove original ranges
                ranges.splice(i, 2);
                ranges.splice(i, 0, ...modifiedRanges);
                modifiedRanges.length = 0;
                i--; // Recheck current position
            }
        }
        result.modified = modifiedLines;
    }
    /**
     * Merge overlapping or adjacent ranges for efficiency
     */
    mergeOverlappingRanges(ranges) {
        if (ranges.length === 0)
            return [];
        // Sort ranges by start line
        const sorted = [...ranges].sort((a, b) => a.startLine - b.startLine);
        const merged = [sorted[0]];
        for (let i = 1; i < sorted.length; i++) {
            const last = merged[merged.length - 1];
            const current = sorted[i];
            // Check if ranges overlap or are adjacent
            if (current.startLine <= last.endLine + 1 && current.type === last.type) {
                // Merge ranges
                last.endLine = Math.max(last.endLine, current.endLine);
            }
            else {
                merged.push(current);
            }
        }
        return merged;
    }
    /**
     * Get only the lines that need re-validation
     */
    getLinesToValidate(input, contextLines = 2) {
        const output = this.computeDiff(input);
        const newLines = input.newContent.split('\n');
        const linesToValidate = [];
        const processedLines = new Set();
        for (const range of output.affectedRanges) {
            if (range.type === 'removed')
                continue;
            // Include context lines before and after
            const start = Math.max(1, range.startLine - contextLines);
            const end = Math.min(newLines.length, range.endLine + contextLines);
            for (let line = start; line <= end; line++) {
                if (!processedLines.has(line)) {
                    processedLines.add(line);
                    linesToValidate.push({
                        lineNumber: line,
                        content: newLines[line - 1]
                    });
                }
            }
        }
        return linesToValidate.sort((a, b) => a.lineNumber - b.lineNumber);
    }
}
exports.DiffAnalyzer = DiffAnalyzer;
//# sourceMappingURL=diffAnalyzer.js.map