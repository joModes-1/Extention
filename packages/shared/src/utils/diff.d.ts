export interface DiffHunk {
    startLine: number;
    endLine: number;
    changedLines: string[];
    contextBefore?: string[];
    contextAfter?: string[];
}
export declare function extractDiffHunks(originalContent: string, modifiedContent: string, contextLines?: number): DiffHunk[];
export declare function mapRangeToOriginal(range: {
    startLine: number;
    endLine: number;
}, offset: number): {
    startLine: number;
    endLine: number;
};
export declare function isIncrementalValidationCandidate(hunks: DiffHunk[], totalLines: number, threshold?: number): boolean;
//# sourceMappingURL=diff.d.ts.map