import * as vscode from 'vscode';
import { Issue, Severity } from '../types/shared';

export interface ExtendedDiagnostic extends vscode.Diagnostic {
    id: string;
    issueData: Issue;
    fix?: {
        replacement: string;
    };
    // Re-declare inherited properties for TypeScript
    source?: string;
    code?: string | number;
    message: string;
    range: vscode.Range;
    tags?: vscode.DiagnosticTag[];
}

export class DiagnosticsManager {
    private diagnosticsCollection: vscode.DiagnosticCollection;
    private diagnosticsMap: Map<string, ExtendedDiagnostic[]> = new Map();

    constructor() {
        this.diagnosticsCollection = vscode.languages.createDiagnosticCollection('aiValidator');
    }

    setDiagnostics(uri: vscode.Uri, issues: Issue[]) {
        const diagnostics: ExtendedDiagnostic[] = issues.map(issue => {
            const diagnostic = this.createDiagnostic(issue);
            return diagnostic;
        });

        this.diagnosticsMap.set(uri.toString(), diagnostics);
        this.diagnosticsCollection.set(uri, diagnostics);
        
        // Note: CodeLens refresh removed - FixCodeLensProvider disabled
        // Only InlineCodeLensProvider is active (for AI auto-fix only)
    }

    private createDiagnostic(issue: Issue): ExtendedDiagnostic {
        // Handle both formats: issue.range and direct line/column properties
        const startLineRaw = issue.range?.startLine ?? issue.line ?? 1;
        const startColRaw = issue.range?.startCol ?? issue.column ?? 1;
        const endLineRaw = issue.endLine ?? issue.range?.endLine ?? startLineRaw;
        const endColRaw = issue.endColumn ?? issue.range?.endCol ?? startColRaw;

        // Our validators are inconsistent about 0/1-based columns. VS Code requires 0-based,
        // but it MUST be non-negative. Clamp everything to safe values.
        const startLine = Math.max(1, Number(startLineRaw) || 1);
        const startCol = Math.max(1, Number(startColRaw) || 1);
        const endLine = Math.max(startLine, Number(endLineRaw) || startLine);
        const endCol = Math.max(startCol, Number(endColRaw) || startCol);

        const range = new vscode.Range(
            startLine - 1,
            startCol - 1,
            endLine - 1,
            endCol - 1
        );

        const diagnostic = new vscode.Diagnostic(
            range,
            issue.message,
            this.mapSeverity(issue.severity)
        ) as ExtendedDiagnostic;

        diagnostic.id = issue.id;
        diagnostic.issueData = issue;
        diagnostic.source = `AI Validator (${issue.source})`;
        diagnostic.code = issue.ruleId || issue.id;
        
        if (issue.suggestedFix) {
            diagnostic.fix = {
                replacement: issue.suggestedFix.replacement
            };
        }

        // Add confidence to message if low
        if (issue.confidence && issue.confidence < 0.7) {
            diagnostic.message += ` (confidence: ${Math.round(issue.confidence * 100)}%)`;
        }

        // Add tags
        if (issue.tags?.includes('security')) {
            diagnostic.tags = [vscode.DiagnosticTag.Unnecessary];
        }

        return diagnostic;
    }

    private mapSeverity(severity: Severity): vscode.DiagnosticSeverity {
        switch (severity) {
            case 'critical':
                return vscode.DiagnosticSeverity.Error;
            case 'major':
                return vscode.DiagnosticSeverity.Error;
            case 'minor':
                return vscode.DiagnosticSeverity.Warning;
            case 'info':
                return vscode.DiagnosticSeverity.Information;
            default:
                return vscode.DiagnosticSeverity.Hint;
        }
    }

    getDiagnostics(uri: vscode.Uri): ExtendedDiagnostic[] {
        return this.diagnosticsMap.get(uri.toString()) || [];
    }

    getDiagnosticAtPosition(uri: vscode.Uri, position: vscode.Position): ExtendedDiagnostic | undefined {
        const diagnostics = this.diagnosticsMap.get(uri.toString());
        if (!diagnostics) return undefined;

        return diagnostics.find(d => d.range.contains(position));
    }

    removeDiagnostic(uri: vscode.Uri, id: string) {
        const diagnostics = this.diagnosticsMap.get(uri.toString());
        if (!diagnostics) return;

        const filtered = diagnostics.filter(d => d.id !== id);
        this.diagnosticsMap.set(uri.toString(), filtered);
        this.diagnosticsCollection.set(uri, filtered);
        
        // Note: CodeLens refresh removed - FixCodeLensProvider disabled
    }

    clearDiagnostics(uri: vscode.Uri) {
        this.diagnosticsMap.delete(uri.toString());
        this.diagnosticsCollection.delete(uri);
        
        // Note: CodeLens refresh removed - FixCodeLensProvider disabled
    }

    clear() {
        this.diagnosticsCollection.clear();
        this.diagnosticsMap.clear();
    }

    getCollection(): vscode.DiagnosticCollection {
        return this.diagnosticsCollection;
    }

    dispose() {
        this.diagnosticsCollection.dispose();
    }
}
