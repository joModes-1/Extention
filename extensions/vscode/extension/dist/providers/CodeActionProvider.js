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
exports.CodeActionProvider = void 0;
const vscode = __importStar(require("vscode"));
class CodeActionProvider {
    constructor(diagnosticsManager) {
        this.diagnosticsManager = diagnosticsManager;
    }
    provideCodeActions(document, range, context, token) {
        const actions = [];
        // Get diagnostics in range
        const diagnostics = context.diagnostics.filter(d => d.issueData !== undefined);
        for (const diagnostic of diagnostics) {
            // Create quick fix action if fix is available
            if (diagnostic.issueData.suggestedFix) {
                const fixAction = this.createFixAction(document, diagnostic);
                if (fixAction) {
                    actions.push(fixAction);
                }
            }
            // Create dismiss action
            const dismissAction = this.createDismissAction(diagnostic);
            actions.push(dismissAction);
            // Create suppress rule action
            const suppressAction = this.createSuppressRuleAction(diagnostic);
            actions.push(suppressAction);
        }
        // Add validate selection action if no diagnostics
        if (diagnostics.length === 0 && !range.isEmpty) {
            const validateAction = new vscode.CodeAction('Validate Selection with AI Validator', vscode.CodeActionKind.Source);
            validateAction.command = {
                command: 'aiValidator.validateSelection',
                title: 'Validate Selection'
            };
            actions.push(validateAction);
        }
        return actions;
    }
    createFixAction(document, diagnostic) {
        if (!diagnostic.issueData.suggestedFix) {
            return null;
        }
        const fix = diagnostic.issueData.suggestedFix;
        const action = new vscode.CodeAction(`Fix: ${fix.description}`, vscode.CodeActionKind.QuickFix);
        action.edit = new vscode.WorkspaceEdit();
        const range = fix.range ?
            new vscode.Range(fix.range.start.line - 1, fix.range.start.character, fix.range.end.line - 1, fix.range.end.character) : diagnostic.range;
        action.edit.replace(document.uri, range, fix.replacement);
        action.diagnostics = [diagnostic];
        action.isPreferred = (diagnostic.issueData.confidence || 0) > 0.8;
        // Add command to send feedback
        action.command = {
            command: 'aiValidator.sendFeedback',
            title: 'Send Feedback',
            arguments: [{
                    issueId: diagnostic.id,
                    accepted: true
                }]
        };
        return action;
    }
    createDismissAction(diagnostic) {
        const action = new vscode.CodeAction('Dismiss This Issue', vscode.CodeActionKind.QuickFix);
        action.command = {
            command: 'aiValidator.rejectFix',
            title: 'Dismiss Issue',
            arguments: [diagnostic.id]
        };
        action.diagnostics = [diagnostic];
        return action;
    }
    createSuppressRuleAction(diagnostic) {
        const action = new vscode.CodeAction(`Suppress Rule: ${diagnostic.issueData.ruleId || diagnostic.issueData.source}`, vscode.CodeActionKind.QuickFix);
        action.command = {
            command: 'aiValidator.suppressRule',
            title: 'Suppress Rule',
            arguments: [{
                    ruleId: diagnostic.issueData.ruleId,
                    source: diagnostic.issueData.source
                }]
        };
        action.diagnostics = [diagnostic];
        return action;
    }
}
exports.CodeActionProvider = CodeActionProvider;
//# sourceMappingURL=CodeActionProvider.js.map