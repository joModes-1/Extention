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
exports.DiagnosticsManager = void 0;
const vscode = __importStar(require("vscode"));
class DiagnosticsManager {
    constructor() {
        this.diagnosticsMap = new Map();
        this.diagnosticsCollection = vscode.languages.createDiagnosticCollection('aiValidator');
    }
    setDiagnostics(uri, issues) {
        const diagnostics = issues.map(issue => {
            const diagnostic = this.createDiagnostic(issue);
            return diagnostic;
        });
        this.diagnosticsMap.set(uri.toString(), diagnostics);
        this.diagnosticsCollection.set(uri, diagnostics);
        // Note: CodeLens refresh removed - FixCodeLensProvider disabled
        // Only InlineCodeLensProvider is active (for AI auto-fix only)
    }
    createDiagnostic(issue) {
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
        const range = new vscode.Range(startLine - 1, startCol - 1, endLine - 1, endCol - 1);
        const diagnostic = new vscode.Diagnostic(range, issue.message, this.mapSeverity(issue.severity));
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
    mapSeverity(severity) {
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
    getDiagnostics(uri) {
        return this.diagnosticsMap.get(uri.toString()) || [];
    }
    getDiagnosticAtPosition(uri, position) {
        const diagnostics = this.diagnosticsMap.get(uri.toString());
        if (!diagnostics)
            return undefined;
        return diagnostics.find(d => d.range.contains(position));
    }
    removeDiagnostic(uri, id) {
        const diagnostics = this.diagnosticsMap.get(uri.toString());
        if (!diagnostics)
            return;
        const filtered = diagnostics.filter(d => d.id !== id);
        this.diagnosticsMap.set(uri.toString(), filtered);
        this.diagnosticsCollection.set(uri, filtered);
        // Note: CodeLens refresh removed - FixCodeLensProvider disabled
    }
    clearDiagnostics(uri) {
        this.diagnosticsMap.delete(uri.toString());
        this.diagnosticsCollection.delete(uri);
        // Note: CodeLens refresh removed - FixCodeLensProvider disabled
    }
    clear() {
        this.diagnosticsCollection.clear();
        this.diagnosticsMap.clear();
    }
    getCollection() {
        return this.diagnosticsCollection;
    }
    dispose() {
        this.diagnosticsCollection.dispose();
    }
}
exports.DiagnosticsManager = DiagnosticsManager;
//# sourceMappingURL=DiagnosticsManager.js.map