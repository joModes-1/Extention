import { DiffAnalyzer, IncrementalValidationInput } from '../diffAnalyzer';

describe('DiffAnalyzer', () => {
  let analyzer: DiffAnalyzer;

  beforeEach(() => {
    analyzer = new DiffAnalyzer();
  });

  describe('computeDiff', () => {
    it('should detect added lines', () => {
      const input: IncrementalValidationInput = {
        originalContent: 'line1\nline2\nline3',
        newContent: 'line1\nline2\nnewline\nline3',
        fileName: 'test.ts'
      };

      const result = analyzer.computeDiff(input);

      expect(result.changes.added).toHaveLength(1);
      expect(result.changes.added[0]).toEqual({
        lineNumber: 3,
        content: 'newline'
      });
      expect(result.affectedRanges).toContainEqual({
        startLine: 3,
        endLine: 3,
        type: 'added'
      });
    });

    it('should detect removed lines', () => {
      const input: IncrementalValidationInput = {
        originalContent: 'line1\nline2\nline3',
        newContent: 'line1\nline3',
        fileName: 'test.ts'
      };

      const result = analyzer.computeDiff(input);

      expect(result.changes.removed).toHaveLength(1);
      expect(result.changes.removed[0]).toEqual({
        lineNumber: 2,
        content: 'line2'
      });
    });

    it('should detect modified lines', () => {
      const input: IncrementalValidationInput = {
        originalContent: 'line1\nold line\nline3',
        newContent: 'line1\nmodified line\nline3',
        fileName: 'test.ts'
      };

      const result = analyzer.computeDiff(input);

      expect(result.changes.modified).toHaveLength(1);
      expect(result.changes.modified[0].content).toBe('modified line');
      expect(result.changes.modified[0].lineNumber).toBe(2);
    });

    it('should handle multiple changes', () => {
      const input: IncrementalValidationInput = {
        originalContent: 'line1\nline2\nline3\nline4',
        newContent: 'line1\nmodified2\nadded\nline3\nline4\nadded2',
        fileName: 'test.ts'
      };

      const result = analyzer.computeDiff(input);

      expect(result.changes.modified.length).toBeGreaterThan(0);
      expect(result.changes.added.length).toBeGreaterThan(0);
      expect(result.affectedRanges.length).toBeGreaterThan(0);
    });

    it('should merge overlapping ranges', () => {
      const input: IncrementalValidationInput = {
        originalContent: 'line1\nline2\nline3\nline4\nline5',
        newContent: 'line1\nnew2\nnew3\nnew4\nline5',
        fileName: 'test.ts'
      };

      const result = analyzer.computeDiff(input);

      // Should merge consecutive modified lines into a single range
      const modifiedRanges = result.affectedRanges.filter(r => r.type === 'modified');
      expect(modifiedRanges).toHaveLength(1);
      expect(modifiedRanges[0].startLine).toBe(2);
      expect(modifiedRanges[0].endLine).toBe(4);
    });

    it('should handle empty files', () => {
      const input: IncrementalValidationInput = {
        originalContent: '',
        newContent: 'line1\nline2',
        fileName: 'test.ts'
      };

      const result = analyzer.computeDiff(input);

      expect(result.changes.added).toHaveLength(2);
      expect(result.changes.removed).toHaveLength(0);
      expect(result.changes.modified).toHaveLength(0);
    });

    it('should handle file deletion', () => {
      const input: IncrementalValidationInput = {
        originalContent: 'line1\nline2',
        newContent: '',
        fileName: 'test.ts'
      };

      const result = analyzer.computeDiff(input);

      expect(result.changes.added).toHaveLength(0);
      expect(result.changes.removed).toHaveLength(2);
      expect(result.changes.modified).toHaveLength(0);
    });
  });

  describe('getLinesToValidate', () => {
    it('should include context lines', () => {
      const input: IncrementalValidationInput = {
        originalContent: 'line1\nline2\nline3\nline4\nline5',
        newContent: 'line1\nline2\nmodified\nline4\nline5',
        fileName: 'test.ts'
      };

      const lines = analyzer.getLinesToValidate(input, 1);

      // Should include line 3 (modified) plus 1 context line before and after
      expect(lines).toHaveLength(3);
      expect(lines[0].lineNumber).toBe(2); // context before
      expect(lines[1].lineNumber).toBe(3); // modified line
      expect(lines[2].lineNumber).toBe(4); // context after
    });

    it('should not include duplicate lines', () => {
      const input: IncrementalValidationInput = {
        originalContent: 'line1\nline2\nline3\nline4',
        newContent: 'line1\nmod2\nmod3\nline4',
        fileName: 'test.ts'
      };

      const lines = analyzer.getLinesToValidate(input, 2);

      // Check for duplicates
      const lineNumbers = lines.map(l => l.lineNumber);
      const uniqueLineNumbers = [...new Set(lineNumbers)];
      expect(lineNumbers).toEqual(uniqueLineNumbers);
    });

    it('should handle boundary conditions', () => {
      const input: IncrementalValidationInput = {
        originalContent: 'line1\nline2',
        newContent: 'modified1\nline2',
        fileName: 'test.ts'
      };

      const lines = analyzer.getLinesToValidate(input, 2);

      // Should not go below line 1
      expect(lines[0].lineNumber).toBe(1);
      // Should include all available lines up to context
      expect(lines.length).toBeLessThanOrEqual(2);
    });

    it('should exclude removed lines from validation', () => {
      const input: IncrementalValidationInput = {
        originalContent: 'line1\nline2\nline3',
        newContent: 'line1\nline3',
        fileName: 'test.ts'
      };

      const lines = analyzer.getLinesToValidate(input, 0);

      // Should not include any lines since only removal happened
      // and we have 0 context lines
      expect(lines).toHaveLength(0);
    });
  });
});
