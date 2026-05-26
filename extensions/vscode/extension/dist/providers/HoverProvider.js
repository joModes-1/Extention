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
exports.HoverProvider = void 0;
const vscode = __importStar(require("vscode"));
class HoverProvider {
    constructor(diagnosticsManager) {
        this.diagnosticsManager = diagnosticsManager;
    }
    provideHover(document, position, token) {
        const diagnostic = this.diagnosticsManager.getDiagnosticAtPosition(document.uri, position);
        if (!diagnostic) {
            return null;
        }
        const markdown = this.createHoverContent(diagnostic, document);
        return new vscode.Hover(markdown, diagnostic.range);
    }
    createHoverContent(diagnostic, document) {
        const markdown = new vscode.MarkdownString();
        markdown.isTrusted = false;
        // Header with severity and source
        const severityIcon = this.getSeverityIcon(diagnostic.issueData.severity);
        markdown.appendMarkdown(`${severityIcon} **${diagnostic.issueData.severity.toUpperCase()}** - ${diagnostic.issueData.source}\n\n`);
        // Message
        markdown.appendMarkdown(`${diagnostic.message}\n\n`);
        // Confidence
        const confidence = diagnostic.issueData.confidence || 0.5;
        const confidencePercent = Math.round(confidence * 100);
        const confidenceBar = this.createConfidenceBar(confidence);
        markdown.appendMarkdown(`**Confidence:** ${confidenceBar} ${confidencePercent}%\n\n`);
        // Rule ID
        if (diagnostic.issueData.ruleId) {
            markdown.appendMarkdown(`**Rule:** \`${diagnostic.issueData.ruleId}\`\n\n`);
        }
        // Tags
        if (diagnostic.issueData.tags && diagnostic.issueData.tags.length > 0) {
            markdown.appendMarkdown(`**Tags:** ${diagnostic.issueData.tags.map((t) => `\`${t}\``).join(', ')}\n\n`);
        }
        // Suggested fix
        if (diagnostic.issueData.suggestedFix) {
            markdown.appendMarkdown(`---\n\n`);
            markdown.appendMarkdown(`**Suggested Fix:**\n\n`);
            markdown.appendMarkdown(`${diagnostic.issueData.suggestedFix.description}\n\n`);
            // Show fix diff
            const original = (document ? document.getText(diagnostic.range) : '') || '';
            const replacement = diagnostic.issueData.suggestedFix.replacement;
            markdown.appendMarkdown('```diff\n');
            markdown.appendMarkdown(`- ${original}\n`);
            markdown.appendMarkdown(`+ ${replacement}\n`);
            markdown.appendMarkdown('```\n\n');
        }
        // Documentation link
        if (diagnostic.issueData.docsUrl) {
            markdown.appendMarkdown(`---\n\n`);
            markdown.appendMarkdown(`[📖 Learn More](${diagnostic.issueData.docsUrl})\n`);
        }
        return markdown;
    }
    getSeverityIcon(severity) {
        switch (severity) {
            case 'critical':
                return '🔴';
            case 'major':
                return '🟠';
            case 'minor':
                return '🟡';
            case 'info':
                return '🔵';
            default:
                return '⚪';
        }
    }
    createConfidenceBar(confidence) {
        const barLength = 10;
        const filledLength = Math.round(confidence * barLength);
        const filled = '█'.repeat(filledLength);
        const empty = '░'.repeat(barLength - filledLength);
        return `[${filled}${empty}]`;
    }
}
exports.HoverProvider = HoverProvider;
//# sourceMappingURL=HoverProvider.js.map