"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.extractDiffHunks = extractDiffHunks;
exports.mapRangeToOriginal = mapRangeToOriginal;
exports.isIncrementalValidationCandidate = isIncrementalValidationCandidate;
function extractDiffHunks(originalContent, modifiedContent, contextLines = 10) {
    const originalLines = originalContent.split('\n');
    const modifiedLines = modifiedContent.split('\n');
    const hunks = [];
    // Simple line-based diff detection
    let i = 0;
    while (i < Math.max(originalLines.length, modifiedLines.length)) {
        if (originalLines[i] !== modifiedLines[i]) {
            const startLine = i + 1; // 1-based line numbers
            const changedLines = [];
            // Find end of change
            while (i < Math.max(originalLines.length, modifiedLines.length) &&
                originalLines[i] !== modifiedLines[i]) {
                if (i < modifiedLines.length) {
                    changedLines.push(modifiedLines[i]);
                }
                i++;
            }
            const endLine = i;
            // Extract context
            const contextBefore = originalLines.slice(Math.max(0, startLine - contextLines - 1), startLine - 1);
            const contextAfter = originalLines.slice(endLine, Math.min(originalLines.length, endLine + contextLines));
            hunks.push({
                startLine,
                endLine,
                changedLines,
                contextBefore,
                contextAfter
            });
        }
        i++;
    }
    return hunks;
}
function mapRangeToOriginal(range, offset) {
    return {
        startLine: range.startLine + offset,
        endLine: range.endLine + offset
    };
}
function isIncrementalValidationCandidate(hunks, totalLines, threshold = 0.3) {
    const changedLines = hunks.reduce((sum, h) => sum + h.changedLines.length, 0);
    return changedLines / totalLines < threshold;
}
//# sourceMappingURL=diff.js.map