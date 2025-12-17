export interface DiffHunk {
  startLine: number;
  endLine: number;
  changedLines: string[];
  contextBefore?: string[];
  contextAfter?: string[];
}

export function extractDiffHunks(
  originalContent: string,
  modifiedContent: string,
  contextLines: number = 10
): DiffHunk[] {
  const originalLines = originalContent.split('\n');
  const modifiedLines = modifiedContent.split('\n');
  const hunks: DiffHunk[] = [];
  
  // Simple line-based diff detection
  let i = 0;
  while (i < Math.max(originalLines.length, modifiedLines.length)) {
    if (originalLines[i] !== modifiedLines[i]) {
      const startLine = i + 1; // 1-based line numbers
      const changedLines: string[] = [];
      
      // Find end of change
      while (
        i < Math.max(originalLines.length, modifiedLines.length) &&
        originalLines[i] !== modifiedLines[i]
      ) {
        if (i < modifiedLines.length) {
          changedLines.push(modifiedLines[i]);
        }
        i++;
      }
      
      const endLine = i;
      
      // Extract context
      const contextBefore = originalLines.slice(
        Math.max(0, startLine - contextLines - 1),
        startLine - 1
      );
      const contextAfter = originalLines.slice(
        endLine,
        Math.min(originalLines.length, endLine + contextLines)
      );
      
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

export function mapRangeToOriginal(
  range: { startLine: number; endLine: number },
  offset: number
): { startLine: number; endLine: number } {
  return {
    startLine: range.startLine + offset,
    endLine: range.endLine + offset
  };
}

export function isIncrementalValidationCandidate(
  hunks: DiffHunk[],
  totalLines: number,
  threshold: number = 0.3
): boolean {
  const changedLines = hunks.reduce((sum, h) => sum + h.changedLines.length, 0);
  return changedLines / totalLines < threshold;
}
