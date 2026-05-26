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
exports.FixCodeActionProvider = void 0;
const vscode = __importStar(require("vscode"));
/**
 * Provides quick fix code actions (light bulb menu) for issues
 */
class FixCodeActionProvider {
    constructor(diagnosticsManager) {
        this.diagnosticsManager = diagnosticsManager;
    }
    provideCodeActions(document, range, context, token) {
        const actions = [];
        const diagnostics = this.diagnosticsManager.getDiagnostics(document.uri);
        // Find diagnostics that intersect with the current range/selection
        const relevantDiagnostics = diagnostics.filter(d => d.range.intersection(range) !== undefined);
        for (const diagnostic of relevantDiagnostics) {
            // If the diagnostic has a suggested fix, create accept/reject actions
            if (diagnostic.issueData?.suggestedFix) {
                // Accept Fix action
                const acceptAction = new vscode.CodeAction(`✅ Accept Fix: ${diagnostic.message.substring(0, 50)}...`, vscode.CodeActionKind.QuickFix);
                acceptAction.command = {
                    command: 'aiValidator.acceptFix',
                    title: 'Accept Fix',
                    arguments: [diagnostic.id]
                };
                acceptAction.diagnostics = [diagnostic];
                acceptAction.isPreferred = true;
                // Show preview of what will be changed in the title
                if (diagnostic.issueData.suggestedFix.replacement !== undefined) {
                    const preview = diagnostic.issueData.suggestedFix.replacement;
                    const shortPreview = preview.substring(0, 50);
                    acceptAction.title = `✅ Accept Fix: ${shortPreview}${preview.length > 50 ? '...' : ''}`;
                }
                actions.push(acceptAction);
                // Reject Fix action
                const rejectAction = new vscode.CodeAction(`❌ Reject Fix (Dismiss Issue)`, vscode.CodeActionKind.QuickFix);
                rejectAction.command = {
                    command: 'aiValidator.rejectFix',
                    title: 'Reject Fix',
                    arguments: [diagnostic.id]
                };
                rejectAction.diagnostics = [diagnostic];
                actions.push(rejectAction);
                // Apply All Fixes action if there are multiple issues
                if (relevantDiagnostics.filter(d => d.issueData?.suggestedFix).length > 1) {
                    const applyAllAction = new vscode.CodeAction(`🚀 Apply All Fixes in Selection`, vscode.CodeActionKind.QuickFix);
                    applyAllAction.command = {
                        command: 'aiValidator.applyAllFixesInRange',
                        title: 'Apply All Fixes',
                        arguments: [document.uri, range]
                    };
                    applyAllAction.isPreferred = false;
                    actions.push(applyAllAction);
                }
            }
            else {
                // Only dismiss action for issues without fixes
                const dismissAction = new vscode.CodeAction(`❌ Dismiss: ${diagnostic.message.substring(0, 50)}...`, vscode.CodeActionKind.QuickFix);
                dismissAction.command = {
                    command: 'aiValidator.rejectFix',
                    title: 'Dismiss Issue',
                    arguments: [diagnostic.id]
                };
                dismissAction.diagnostics = [diagnostic];
                actions.push(dismissAction);
            }
        }
        // Add a "Fix All Issues in File" action if there are fixable issues
        if (diagnostics.some(d => d.issueData?.suggestedFix) && actions.length > 0) {
            const fixAllAction = new vscode.CodeAction(`🔧 Fix All Issues in File`, vscode.CodeActionKind.QuickFix);
            fixAllAction.command = {
                command: 'aiValidator.fixCurrentFile',
                title: 'Fix All Issues in File',
                arguments: []
            };
            actions.push(fixAllAction);
        }
        return actions;
    }
}
exports.FixCodeActionProvider = FixCodeActionProvider;
FixCodeActionProvider.providedCodeActionKinds = [
    vscode.CodeActionKind.QuickFix
];
//# sourceMappingURL=FixCodeActionProvider.js.map