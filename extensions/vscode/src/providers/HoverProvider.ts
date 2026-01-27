import * as vscode from 'vscode';
import { DiagnosticsManager, ExtendedDiagnostic } from '../diagnostics/DiagnosticsManager';

export class HoverProvider implements vscode.HoverProvider {
    constructor(private diagnosticsManager: DiagnosticsManager) {}

    provideHover(
        document: vscode.TextDocument,
        position: vscode.Position,
        token: vscode.CancellationToken
    ): vscode.ProviderResult<vscode.Hover> {
        const diagnostic = this.diagnosticsManager.getDiagnosticAtPosition(
            document.uri,
            position
        );

        if (!diagnostic) {
            return null;
        }

        const markdown = this.createHoverContent(diagnostic);
        return new vscode.Hover(markdown, diagnostic.range);
    }

    private createHoverContent(diagnostic: ExtendedDiagnostic): vscode.MarkdownString {
        const markdown = new vscode.MarkdownString();
        markdown.isTrusted = true;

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
            markdown.appendMarkdown(`**Tags:** ${diagnostic.issueData.tags.map((t: string) => `\`${t}\``).join(', ')}\n\n`);
        }

        // Suggested fix
        if (diagnostic.issueData.suggestedFix) {
            markdown.appendMarkdown(`---\n\n`);
            markdown.appendMarkdown(`**Suggested Fix:**\n\n`);
            markdown.appendMarkdown(`${diagnostic.issueData.suggestedFix.description}\n\n`);
            
            // Show fix diff
            const original = vscode.window.activeTextEditor?.document.getText(diagnostic.range) || '';
            const replacement = diagnostic.issueData.suggestedFix.replacement;
            
            markdown.appendMarkdown('```diff\n');
            markdown.appendMarkdown(`- ${original}\n`);
            markdown.appendMarkdown(`+ ${replacement}\n`);
            markdown.appendMarkdown('```\n\n');
            
            // Actions
            markdown.appendMarkdown(`[Apply Fix](command:aiValidator.acceptFix?${encodeURIComponent(JSON.stringify({ issueId: diagnostic.id }))}) | `);
            markdown.appendMarkdown(`[Dismiss](command:aiValidator.rejectFix?${encodeURIComponent(JSON.stringify({ issueId: diagnostic.id }))})\n\n`);
        }

        // Documentation link
        if (diagnostic.issueData.docsUrl) {
            markdown.appendMarkdown(`---\n\n`);
            markdown.appendMarkdown(`[📖 Learn More](${diagnostic.issueData.docsUrl})\n`);
        }

        return markdown;
    }

    private getSeverityIcon(severity: string): string {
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

    private createConfidenceBar(confidence: number): string {
        const barLength = 10;
        const filledLength = Math.round(confidence * barLength);
        const filled = '█'.repeat(filledLength);
        const empty = '░'.repeat(barLength - filledLength);
        return `[${filled}${empty}]`;
    }
}
