import * as diff from 'diff';

export interface DiffResult {
  added: LineChange[];
  removed: LineChange[];
  modified: LineChange[];
}

export interface LineChange {
  lineNumber: number;
  content: string;
  originalLineNumber?: number;
}

export interface IncrementalValidationInput {
  originalContent: string;
  newContent: string;
  fileName: string;
}

export interface IncrementalValidationOutput {
  changes: DiffResult;
  affectedRanges: AffectedRange[];
}

export interface AffectedRange {
  startLine: number;
  endLine: number;
  type: 'added' | 'removed' | 'modified';
}

/**
 * Analyzes differences between original and new content
 * Returns only the changed lines and their positions
 */
export class DiffAnalyzer {
  /**
   * Compute incremental changes between original and new content
   */
  public computeDiff(input: IncrementalValidationInput): IncrementalValidationOutput {
    const { originalContent, newContent } = input;
    
    // Split content into lines for comparison
    const originalLines = originalContent.split('\n');
    const newLines = newContent.split('\n');
    
    // Compute unified diff
    const changes = diff.diffLines(originalContent, newContent);
    
    const result: DiffResult = {
      added: [],
      removed: [],
      modified: []
    };
    
    const affectedRanges: AffectedRange[] = [];
    let currentLineOriginal = 1;
    let currentLineNew = 1;
    
    for (const change of changes) {
      if (change.added) {
        // Lines added in new content
        const startLine = currentLineNew;
        const endLine = currentLineNew + change.value.length - 1;
        
        for (let i = 0; i < change.value.length; i++) {
          result.added.push({
            lineNumber: currentLineNew + i,
            content: change.value[i]
          });
        }
        
        affectedRanges.push({
          startLine,
          endLine,
          type: 'added'
        });
        
        currentLineNew += change.value.length;
      } else if (change.removed) {
        // Lines removed from original content
        const startLine = currentLineOriginal;
        const endLine = currentLineOriginal + change.value.length - 1;
        
        for (let i = 0; i < change.value.length; i++) {
          result.removed.push({
            lineNumber: currentLineOriginal + i,
            content: change.value[i]
          });
        }
        
        affectedRanges.push({
          startLine: currentLineNew,
          endLine: currentLineNew,
          type: 'removed'
        });
        
        currentLineOriginal += change.value.length;
      } else {
        // Unchanged lines
        currentLineOriginal += change.value.length;
        currentLineNew += change.value.length;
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
  private detectModifiedLines(result: DiffResult, ranges: AffectedRange[]): void {
    const modifiedLines: LineChange[] = [];
    const modifiedRanges: AffectedRange[] = [];
    
    // Find consecutive removed/added pairs
    for (let i = 0; i < ranges.length - 1; i++) {
      const current = ranges[i];
      const next = ranges[i + 1];
      
      if (current.type === 'removed' && next.type === 'added' &&
          Math.abs(current.startLine - next.startLine) <= 1) {
        // This is a modification
        const removedCount = result.removed.filter(r => 
          r.lineNumber >= current.startLine && r.lineNumber <= current.endLine
        ).length;
        
        const addedLines = result.added.filter(a =>
          a.lineNumber >= next.startLine && a.lineNumber <= next.endLine
        );
        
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
        result.added = result.added.filter(a =>
          a.lineNumber < next.startLine || a.lineNumber > next.endLine
        );
        
        result.removed = result.removed.filter(r =>
          r.lineNumber < current.startLine || r.lineNumber > current.endLine
        );
        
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
  private mergeOverlappingRanges(ranges: AffectedRange[]): AffectedRange[] {
    if (ranges.length === 0) return [];
    
    // Sort ranges by start line
    const sorted = [...ranges].sort((a, b) => a.startLine - b.startLine);
    const merged: AffectedRange[] = [sorted[0]];
    
    for (let i = 1; i < sorted.length; i++) {
      const last = merged[merged.length - 1];
      const current = sorted[i];
      
      // Check if ranges overlap or are adjacent
      if (current.startLine <= last.endLine + 1 && current.type === last.type) {
        // Merge ranges
        last.endLine = Math.max(last.endLine, current.endLine);
      } else {
        merged.push(current);
      }
    }
    
    return merged;
  }
  
  /**
   * Get only the lines that need re-validation
   */
  public getLinesToValidate(
    input: IncrementalValidationInput,
    contextLines: number = 2
  ): { lineNumber: number; content: string }[] {
    const output = this.computeDiff(input);
    const newLines = input.newContent.split('\n');
    const linesToValidate: { lineNumber: number; content: string }[] = [];
    const processedLines = new Set<number>();
    
    for (const range of output.affectedRanges) {
      if (range.type === 'removed') continue;
      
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
