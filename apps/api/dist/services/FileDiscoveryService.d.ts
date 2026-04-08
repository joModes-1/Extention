export interface DiscoveredFile {
    path: string;
    relativePath: string;
    size: number;
    language: string;
    isEntryPoint: boolean;
    lineCount: number;
    lastModified: Date;
    content?: string;
}
export interface DiscoveryResult {
    fileCount: number;
    totalLines: number;
    totalSizeBytes: number;
    estimatedCost: number;
    estimatedTimeSeconds: number;
    files: DiscoveredFile[];
    largeFiles: Array<{
        path: string;
        size: number;
        relativePath: string;
    }>;
    entryPoints: string[];
    languages: Map<string, number>;
    costBreakdown?: {
        model: string;
        inputTokens: number;
        outputTokens: number;
        inputCost: number;
        outputCost: number;
        description: string;
    };
}
export interface DiscoveryOptions {
    includePattern?: string;
    excludePatterns?: string[];
    maxFileSizeBytes?: number;
    maxFiles?: number;
    aiModel?: string;
}
export declare class FileDiscoveryService {
    discover(workspaceRoot: string, options?: DiscoveryOptions): Promise<DiscoveryResult>;
    private createEmptyResult;
    private scanDirectory;
    private shouldExclude;
    private detectLanguage;
    private isEntryPoint;
    private countLines;
    private sortByPriority;
}
export declare const fileDiscoveryService: FileDiscoveryService;
//# sourceMappingURL=FileDiscoveryService.d.ts.map