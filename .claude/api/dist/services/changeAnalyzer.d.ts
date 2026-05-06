export interface ChangeAnalysis {
    isMeaningful: boolean;
    changeType: 'logic' | 'refactor' | 'docs' | 'style' | 'unknown';
    details: string[];
}
export declare class ChangeAnalyzer {
    analyze(filePath: string, oldContent?: string): Promise<ChangeAnalysis>;
}
//# sourceMappingURL=changeAnalyzer.d.ts.map