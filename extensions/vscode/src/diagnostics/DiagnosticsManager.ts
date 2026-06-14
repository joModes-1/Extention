import * as vscode from 'vscode';
import { Issue, Severity } from '../types/shared';

export interface ExtendedDiagnostic extends vscode.Diagnostic {
    id: string;
    issueData: Issue;
    fix?: {
        replacement: string;
    };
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
    }

    private createDiagnostic(issue: Issue): ExtendedDiagnostic {
        // Validators emit 1-based line/column. Convert to 0-based for VS Code and clamp
        // to non-negative. Use a small helper so NaN/undefined fall to 1 but a valid 0
        // is preserved (||-fallback would coerce 0 to 1 incorrectly).
        const toOneBased = (v: unknown, fallback: number): number => {
            const n = Number(v);
            return Number.isFinite(n) && n >= 1 ? n : fallback;
        };

        const startLine = toOneBased(issue.range?.startLine ?? issue.line, 1);
        const startCol = toOneBased(issue.range?.startCol ?? issue.column, 1);
        const endLine = Math.max(startLine, toOneBased(issue.endLine ?? issue.range?.endLine, startLine));
        const endCol = Math.max(startCol, toOneBased(issue.endColumn ?? issue.range?.endCol, startCol));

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

        // DiagnosticTag.Unnecessary (dimmed/strikethrough) must NOT be used for
        // security findings — it makes them visually disappear (SEC-P2-05).
        // No tag = solid underline = correct presentation for security issues.

        return diagnostic;
    }

    private mapSeverity(severity: Severity): vscode.DiagnosticSeverity {
        switch (severity) {
            case 'critical':
                return vscode.DiagnosticSeverity.Error;
            case 'major':
                return vscode.DiagnosticSeverity.Warning;
            case 'minor':
                return vscode.DiagnosticSeverity.Information;
            case 'info':
                return vscode.DiagnosticSeverity.Hint;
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
    }

    clearDiagnostics(uri: vscode.Uri) {
        this.diagnosticsMap.delete(uri.toString());
        this.diagnosticsCollection.delete(uri);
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
