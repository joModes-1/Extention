import * as vscode from 'vscode';
import * as crypto from 'crypto';
import { DiagnosticsManager } from './diagnostics/DiagnosticsManager';
import { StatusBarManager } from './ui/StatusBarManager';
import { ValidationPanel } from './panel/ValidationPanel';
import { ConfigurationManager } from './config/ConfigurationManager';
import { ValidationClient } from './client/ValidationClient';
import { InlineDiffProvider } from './providers/InlineDiffProvider';
import { InlineCodeLensProvider } from './providers/InlineCodeLensProvider';

// Lazy-loaded components
let validationClient: ValidationClient | undefined;
let diagnosticsManager: DiagnosticsManager | undefined;
let lastValidationResult: any = null; // Store the last validation result
let configManager: ConfigurationManager | undefined;
let isInitialized = false;
let initPromise: Promise<void> | undefined;
let statusBar: StatusBarManager | undefined;
let panel: ValidationPanel | undefined;
let autoFixEnabled: boolean = false;
let lastChangeTime: Map<string, number> = new Map();
let debounceTimers: Map<string, NodeJS.Timeout> = new Map();
let activeValidations = new Set<string>();
let filesBeingReloaded = new Set<string>();  // Track files being reloaded after fixes
let rateLimitedUntil = 0;
let consecutiveRateLimits = 0;
let fileValidationCooldowns = new Map<string, number>();
let dailyTokenUsage = 0;
let lastTokenReset = new Date().toDateString();
let validationAttempts: number[] = []; // Track validation attempts for rate limiting
const MAX_DAILY_TOKENS = 500000; // Increased limit for production use
const VALIDATION_COOLDOWN = 2000; // 2 seconds between validations
const MAX_ATTEMPTS_PER_MINUTE = 30; // Allow 30 validations per minute
const ATTEMPT_WINDOW = 60000; // 1 minute window
let inlineDiffProvider: InlineDiffProvider | undefined;
let inlineCodeLensProvider: InlineCodeLensProvider | undefined;
// let sidebarView: SidebarViewProvider | undefined; // Not used

let extensionUriForPanel: vscode.Uri | undefined;

let lastValidatedHash: Map<string, string> = new Map();
let pendingAIFixFiles = new Set<string>();
let validationInProgress = false;
let queuedValidation: (() => Promise<void>) | null = null;
let skippedFilesDuringScan = new Set<string>(); // Track files to skip during project scan

function hashText(text: string): string {
    return crypto.createHash('sha256').update(text).digest('hex');
}

async function runSingleFlight(task: () => Promise<void>): Promise<void> {
    if (validationInProgress) {
        queuedValidation = task;
        return;
    }
    validationInProgress = true;
    try {
        await task();
    } finally {
        validationInProgress = false;
        const nextTask = queuedValidation;
        queuedValidation = null;
        if (nextTask) {
            void runSingleFlight(nextTask);
        }
    }
}

/**
 * Lazy initialization of components
 */
async function ensureInitialized(context: vscode.ExtensionContext): Promise<void> {
    if (isInitialized) {
        return;
    }
    
    // Return existing promise if initialization is in progress
    if (initPromise) {
        return initPromise;
    }
    
    initPromise = doInitialize(context);
    return initPromise;
}

async function doInitialize(context: vscode.ExtensionContext): Promise<void> {
    try {
        console.log('AI Validator: Starting lazy initialization...');
        
        // Initialize components
        configManager = new ConfigurationManager();
        validationClient = new ValidationClient(configManager);
        diagnosticsManager = new DiagnosticsManager();
        statusBar = new StatusBarManager();
        inlineDiffProvider = new InlineDiffProvider();
        inlineCodeLensProvider = new InlineCodeLensProvider(inlineDiffProvider);
        
        // Defer heavy UI components initialization
        setTimeout(() => {
            if (!panel) {
                panel = new ValidationPanel(context.extensionUri);
            }
            if (configManager && configManager.get('autoValidate')) {
                context.subscriptions.push(
                    vscode.workspace.onDidSaveTextDocument(async (document: vscode.TextDocument) => {
                        await ensureInitialized(context);
                        await validateFile(document);
                        await handleAICodeDetection(document, [], autoFixEnabled);
                    })
                );
            }
            
            // Removed unused providers for now
        }, 2000);
        
        // Watch for text changes to detect AI-generated code
        // Auto-enable AI Fix Engine by default
        const savedAutoFixEnabled = configManager.get('autoFixEnabled');
        if (savedAutoFixEnabled === undefined || savedAutoFixEnabled === null) {
            // First time - enable by default
            const config = vscode.workspace.getConfiguration('aiValidator');
            await config.update('autoFixEnabled', false, vscode.ConfigurationTarget.Workspace);
            autoFixEnabled = false;
            console.log('✅ [AIFixEngine] 🤖 AI Fix Engine set to suggestions-only by default');
        } else {
            // Use saved setting
            const previous = savedAutoFixEnabled as boolean;
            autoFixEnabled = false;
            if (previous) {
                const config = vscode.workspace.getConfiguration('aiValidator');
                await config.update('autoFixEnabled', false, vscode.ConfigurationTarget.Workspace);
                console.log('[AIFixEngine] 🤖 Migrated autoFixEnabled=true -> suggestions-only (disabled)');
            }
            console.log('[AIFixEngine] 🤖 AI Fix Engine running in suggestions-only mode');
            if (validationClient) {
                try {
                    await validationClient.disableAutoFix();
                } catch (err) {
                    console.warn('[AIFixEngine] Could not disable server-side AI Fix Engine:', err);
                }
            }
        }
        
        context.subscriptions.push(
            vscode.workspace.onDidChangeTextDocument(async (event) => {
                // Always detect AI code, even if auto-fix is disabled (for logging)
                if (event.document.uri.scheme === 'file') {
                    // Use debounced handler to prevent spam
                    handleAICodeDetection(event.document, event.contentChanges, autoFixEnabled);
                }
            })
        );
        
        // Connect to WebSocket in background (non-blocking)
        const apiKey = configManager.get('apiKey') as string;
        if (apiKey) {
            // Defer WebSocket connection to not block activation
            setTimeout(() => {
                validationClient?.connectWebSocket();
            }, 500);
        }
        
        statusBar.update('Ready');
        isInitialized = true;
        console.log('AI Validator: Initialization complete');
    } catch (error) {
        console.error('AI Validator: Initialization failed', error);
        vscode.window.showErrorMessage('AI Validator failed to initialize properly');
        throw error;
    } finally {
        initPromise = undefined;
    }
}

export function activate(context: vscode.ExtensionContext) {
    console.log('AI Validator extension activating (fast mode)');

    extensionUriForPanel = context.extensionUri;
    
    // Start background initialization immediately (non-blocking)
    setTimeout(() => {
        if (!isInitialized && !initPromise) {
            console.log('AI Validator: Starting background preload...');
            ensureInitialized(context).catch(err => 
                console.error('Background initialization failed:', err)
            );
        }
    }, 0);
    
    // Register commands immediately with lazy initialization
    const commands = [
        vscode.commands.registerCommand('aiValidator.validateSelection', async () => {
            await ensureInitialized(context);
            return validateSelection();
        }),
        vscode.commands.registerCommand('aiValidator.validateFile', async () => {
            await ensureInitialized(context);
            return validateFile();
        }),
        vscode.commands.registerCommand('aiValidator.openPanel', async () => {
            await ensureInitialized(context);
            if (!panel) {
                panel = new ValidationPanel(context.extensionUri);
            }
            panel.show();
        }),
        vscode.commands.registerCommand('aiValidator.acceptFix', async (issueId?: string) => {
            await ensureInitialized(context);
            return acceptFix(issueId);
        }),
        vscode.commands.registerCommand('aiValidator.rejectFix', async (issueId?: string) => {
            await ensureInitialized(context);
            return rejectFix(issueId);
        }),
        vscode.commands.registerCommand('aiValidator.sendFeedback', async (feedback) => {
            await ensureInitialized(context);
            return sendFeedback(feedback);
        }),
        vscode.commands.registerCommand('aiValidator.suppressRule', async (ruleInfo) => {
            await ensureInitialized(context);
            return suppressRule(ruleInfo);
        }),
        vscode.commands.registerCommand('aiValidator.configure', async () => {
            await ensureInitialized(context);
            return configure();
        }),
        vscode.commands.registerCommand('aiValidator.enableAutoFix', async () => {
            await ensureInitialized(context);
            return enableAutoFix();
        }),
        vscode.commands.registerCommand('aiValidator.disableAutoFix', async () => {
            await ensureInitialized(context);
            return disableAutoFix();
        }),
        vscode.commands.registerCommand('aiValidator.toggleAutoFix', async () => {
            await ensureInitialized(context);
            return toggleAutoFix();
        }),
        vscode.commands.registerCommand('aiValidator.forceEnableAIFix', async () => {
            await ensureInitialized(context);
            console.log('🚀 [AIFixEngine] Force enabling AI Fix Engine...');
            autoFixEnabled = true;
            const config = vscode.workspace.getConfiguration('aiValidator');
            await config.update('autoFixEnabled', true, vscode.ConfigurationTarget.Workspace);
            if (statusBar) statusBar.update('🤖 AI Fix enabled');
            vscode.window.showInformationMessage('🤖 AI Fix Engine force-enabled! Try pasting some AI code.');
            console.log('✅ [AIFixEngine] AI Fix Engine force-enabled successfully');
        }),
        vscode.commands.registerCommand('aiValidator.fixCurrentFile', async () => {
            await ensureInitialized(context);
            return fixCurrentFile();
        }),
        vscode.commands.registerCommand('aiValidator.fixEntireProject', async () => {
            await ensureInitialized(context);
            return fixEntireProject();
        }),
        vscode.commands.registerCommand('aiValidator.applyAllFixesInRange', async (uri: vscode.Uri, range: vscode.Range) => {
            await ensureInitialized(context);
            return applyAllFixesInRange(uri, range);
        }),
        vscode.commands.registerCommand('aiValidator.showDiff', async (uri: vscode.Uri, block: any, diagnostics: any[]) => {
            await ensureInitialized(context);
            return showDiffPreview(uri, block, diagnostics);
        }),
        vscode.commands.registerCommand('aiValidator.acceptInlineEdit', async (uri: vscode.Uri) => {
            await ensureInitialized(context);
            if (inlineDiffProvider) {
                // Mark file to prevent re-validation
                const filePath = uri.fsPath;
                filesBeingReloaded.add(filePath);
                
                // Accept = keep the applied changes (just clear decorations)
                inlineDiffProvider.clearDiffs(uri);
                vscode.window.showInformationMessage('✅ AI fixes accepted');
                
                // Clear the flag after a delay
                setTimeout(() => filesBeingReloaded.delete(filePath), 3000);
                return true;
            }
        }),
        vscode.commands.registerCommand('aiValidator.rejectInlineEdit', async (uri: vscode.Uri) => {
            await ensureInitialized(context);
            if (inlineDiffProvider) {
                // Mark file to prevent re-validation during revert
                const filePath = uri.fsPath;
                filesBeingReloaded.add(filePath);
                
                // Reject = revert to original content
                const result = await inlineDiffProvider.revertChanges(uri);
                
                // Clear the flag after a delay
                setTimeout(() => filesBeingReloaded.delete(filePath), 3000);
                return result;
            }
        })
    ];
    
    commands.forEach(cmd => context.subscriptions.push(cmd));
    
    // Quick activation complete
    console.log('AI Validator extension activated (commands registered)');
    
    // Lazy initialization of providers
    ensureInitialized(context).then(() => {
        // DISABLED: FixCodeLensProvider - We don't want Accept/Reject buttons on manual validation
        // Only InlineCodeLensProvider should show buttons for AI auto-fix
        if (diagnosticsManager) {
            // Register CodeAction provider for quick fixes
            const codeActionProvider = new (require('./providers/FixCodeActionProvider').FixCodeActionProvider)(diagnosticsManager);
            const codeActionDisposable = vscode.languages.registerCodeActionsProvider(
                { scheme: 'file', pattern: '**/*.{js,jsx,ts,tsx,py,java,cs,cpp,c,h}' },
                codeActionProvider,
                {
                    providedCodeActionKinds: [
                        vscode.CodeActionKind.QuickFix
                    ]
                }
            );
            context.subscriptions.push(codeActionDisposable);
            
            // Register inline diff CodeLens provider
            if (inlineCodeLensProvider) {
                const inlineCodeLensDisposable = vscode.languages.registerCodeLensProvider(
                    { scheme: 'file', pattern: '**/*.{js,jsx,ts,tsx,py,java,cs,cpp,c,h}' },
                    inlineCodeLensProvider
                );
                context.subscriptions.push(inlineCodeLensDisposable);
            }
            
            console.log('AI Validator providers registered (CodeLens & CodeActions)');
        }
    }).catch(err => {
        console.error('Failed to initialize providers:', err);
    });
}

async function validateSelection() {
    if (!validationClient || !diagnosticsManager || !statusBar) {
        vscode.window.showErrorMessage('Extension not fully initialized yet');
        return;
    }
    
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
        vscode.window.showWarningMessage('No active editor');
        return;
    }
    
    const document = editor.document;
    const content = document.getText();
    const fileName = document.fileName;
    const language = document.languageId;
    
    // Get selection if any
    const selection = editor.selection;
    let validationContent = content;
    let selectionRanges: Array<{start: number; end: number}> | undefined;
    
    if (!selection.isEmpty) {
        validationContent = document.getText(selection);
        selectionRanges = [{
            start: document.offsetAt(selection.start),
            end: document.offsetAt(selection.end)
        }];
    }
    
    statusBar.update('Validating...', true);
    
    try {
        const result = await validationClient.validateSync({
            content: validationContent,
            fileName,
            language,
            preferences: {
                maxIssues: configManager?.get('maxIssues') as number || 100,
                privacyMode: configManager?.get('privacyMode') as string || 'local-first',
                skipArchitectural: true
            },
            selectionRanges
        });
        
        if (result) {
            // Store the validation result for Apply Fix and Dismiss buttons
            lastValidationResult = result;
            
            diagnosticsManager.setDiagnostics(document.uri, result.issues || []);
            
            if (panel) {
                panel.update(result);
            }
            
            const issueCount = result.issues?.length || 0;
            if (issueCount === 0) {
                statusBar.update('✓ No issues', false);
                vscode.window.showInformationMessage('No issues found');
            } else {
                const counts = result.issues.reduce(
                    (acc: any, issue: any) => {
                        switch (issue.severity) {
                            case 'critical': acc.critical += 1; break;
                            case 'major': acc.major += 1; break;
                            case 'minor': acc.minor += 1; break;
                        }
                        return acc;
                    },
                    { critical: 0, major: 0, minor: 0 }
                );
                const summary = `Found ${counts.critical} critical, ${counts.major} major, ${counts.minor} minor issues`;
                
                if (counts.critical > 0) {
                    vscode.window.showErrorMessage(summary);
                } else if (counts.major > 0) {
                    vscode.window.showWarningMessage(summary);
                } else {
                    vscode.window.showInformationMessage(summary);
                }
                
                statusBar.update(`${result.issues.length} issues found`, false);
            }
        }
    } catch (error: any) {
        // Better error handling with specific messages
        let errorMessage = 'Validation failed';
        
        if (error?.status === 429) {
            const waitMs = Number(error?.retryAfterMs) || 0;
            const waitSeconds = waitMs > 0 ? Math.ceil(waitMs / 1000) : undefined;
            errorMessage = waitSeconds
                ? `Rate limit exceeded. Try again in ${waitSeconds}s.`
                : 'Rate limit exceeded. Please try again later.';
        }
        
        if (error.code === 'ECONNREFUSED') {
            errorMessage = 'Cannot connect to API server. Please ensure the server is running on ' + (configManager?.get('apiUrl') as string || 'http://localhost:3000');
        } else if (error.response) {
            // The request was made and the server responded with error
            const status = error.response.status;
            const data = error.response.data;
            
            if (status === 401) {
                errorMessage = 'Authentication failed. Please check your API key in settings.';
            } else if (status === 429) {
                errorMessage = 'Rate limit exceeded. Please try again later.';
            } else if (data?.error?.message) {
                errorMessage = `Server error: ${data.error.message}`;
            } else {
                errorMessage = `Server error (${status}): ${error.message}`;
            }
        } else if (error.request) {
            // Request was made but no response
            errorMessage = 'No response from server. Check your network connection and server status.';
        } else {
            // Something else happened
            errorMessage = `Validation error: ${error.message}`;
        }
        
        vscode.window.showErrorMessage(errorMessage);
        console.error('[AI Validator] Validation error:', error);
        statusBar.update('Error', false);
    }
}

async function validateFile(targetDocument?: vscode.TextDocument) {
    if (!validationClient || !diagnosticsManager || !statusBar) {
        vscode.window.showErrorMessage('Extension not fully initialized yet');
        return;
    }
    
    const editor = vscode.window.activeTextEditor;
    const document = targetDocument ?? editor?.document;
    if (!document) {
        vscode.window.showWarningMessage('No active editor');
        return;
    }

    const content = document.getText();
    const filePath = document.fileName;
    const contentHash = hashText(content);
    if (lastValidatedHash.get(filePath) === contentHash) {
        return;
    }
    
    statusBar.update('Validating...', true);

    try {
        await runSingleFlight(async () => {
            const result = await validationClient!.validateSync({
                content,
                fileName: filePath,
                language: document.languageId,
                preferences: {
                    maxIssues: configManager?.get('maxIssues') as number || 100,
                    privacyMode: configManager?.get('privacyMode') as string || 'local-first',
                    skipArchitectural: true
                }
            });

            // Check if result and issues exist
            if (!result || !result.issues) {
                vscode.window.showWarningMessage('No validation results received');
                statusBar!.update('No issues', false);
                return;
            }

            lastValidatedHash.set(filePath, contentHash);
            
            // Store the validation result for Apply Fix and Dismiss buttons
            lastValidationResult = result;

            // Update diagnostics to show squiggly lines in editor
            diagnosticsManager!.setDiagnostics(document.uri, result.issues);
            
            // Always create/update and show panel with results
            if (!panel) {
                panel = new ValidationPanel(extensionUriForPanel ?? vscode.Uri.file(process.cwd()));
            }
            panel.update(result);
            panel.show();
            
            // Show a message about the results
            const fixableCount = result.issues.filter((i: any) => i.suggestedFix).length;
            if (fixableCount > 0) {
                vscode.window.showInformationMessage(
                    `Found ${result.issues.length} issues (${fixableCount} fixable). Use 'Open Validation Panel' to see details.`,
                    'Open Panel'
                ).then(selection => {
                    if (selection === 'Open Panel') {
                        vscode.commands.executeCommand('aiValidator.openPanel');
                    }
                });
            }
            
            statusBar!.update(`${result.issues.length} issues found`);
        });
    } catch (error: any) {
        // Better error handling with specific messages
        let errorMessage = 'Validation failed';
        
        if (error.code === 'ECONNREFUSED') {
            errorMessage = 'Cannot connect to API server. Please ensure the server is running on ' + (configManager?.get('apiUrl') as string || 'http://localhost:3000');
        } else if (error.response) {
            // The request was made and the server responded with error
            const status = error.response.status;
            const data = error.response.data;
            
            if (status === 401) {
                errorMessage = 'Authentication failed. Please check your API key in settings.';
            } else if (status === 429) {
                errorMessage = 'Rate limit exceeded. Please try again later.';
            } else if (data?.error?.message) {
                errorMessage = `Server error: ${data.error.message}`;
            } else {
                errorMessage = `Server error (${status}): ${error.message}`;
            }
        } else if (error.request) {
            // Request was made but no response
            errorMessage = 'No response from server. Check your network connection and server status.';
        } else {
            // Something else happened
            errorMessage = `Validation error: ${error.message}`;
        }
        
        vscode.window.showErrorMessage(errorMessage);
        console.error('[AI Validator] Validation error:', error);
        statusBar.update('Error', false);
    }
}

async function acceptFix(issueId?: string) {
    if (!validationClient) {
        vscode.window.showErrorMessage('Extension not fully initialized yet');
        return;
    }
    
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
        vscode.window.showErrorMessage('No active editor');
        return;
    }

    let issue: any = null;
    
    if (issueId) {
        // Find issue by ID from last validation result
        if (lastValidationResult && lastValidationResult.issues) {
            issue = lastValidationResult.issues.find((i: any) => i.id === issueId);
        }
    } else {
        // Find issue at cursor position
        const position = editor.selection.active;
        if (diagnosticsManager) {
            const diagnostic = diagnosticsManager.getDiagnosticAtPosition(
                editor.document.uri,
                position
            );
            if (diagnostic && lastValidationResult && lastValidationResult.issues) {
                issue = lastValidationResult.issues.find((i: any) => i.id === diagnostic.id);
            }
        }
    }

    if (issue && issue.suggestedFix) {
        try {
            // Mark file as being fixed to prevent re-triggering
            filesBeingReloaded.add(editor.document.fileName);
            
            statusBar?.update('✅ Accepting fix...', true);
            
            // Call the backend API to apply the fix
            const result = await validationClient.applyFixes(editor.document.fileName, [issue]);
            
            if (result.success || result.data) {
                vscode.window.showInformationMessage(`✅ Fix applied: ${issue.message}`);
                
                // Immediately reload the document without delay
                const uri = vscode.Uri.file(editor.document.fileName);
                await vscode.commands.executeCommand('workbench.action.files.revert', uri);
                
                // Clear the reload flag immediately
                filesBeingReloaded.delete(editor.document.fileName);
                
                // Send feedback
                await validationClient.sendFeedback({
                    issueId: issue.id,
                    accepted: true
                });
                
                // Clear diagnostics for this issue
                if (diagnosticsManager) {
                    diagnosticsManager.removeDiagnostic(editor.document.uri, issue.id);
                }
                
                statusBar?.update('✅ Fix accepted', false);
                console.log('[AI Validator] Fix accepted and applied successfully');
            } else {
                filesBeingReloaded.delete(editor.document.fileName);
                vscode.window.showErrorMessage(`Failed to apply fix: ${result.error || 'Unknown error'}`);
                statusBar?.update('❌ Fix failed', false);
            }
        } catch (error: any) {
            filesBeingReloaded.delete(editor.document.fileName);
            console.error('Error applying fix:', error);
            vscode.window.showErrorMessage(`Error applying fix: ${error.message || error}`);
            statusBar?.update('❌ Error', false);
        }
    } else {
        vscode.window.showInformationMessage('No fixable issue found at cursor position. Run "Validate File" first, then place cursor on an issue.');
        statusBar?.update('⚠️ No fix found', false);
    }
}

async function rejectFix(issueId?: string) {
    if (!validationClient) {
        vscode.window.showErrorMessage('Extension not fully initialized yet');
        return;
    }
    
    const editor = vscode.window.activeTextEditor;
    if (!editor && !issueId) {
        vscode.window.showErrorMessage('No active editor');
        return;
    }

    let targetIssueId = issueId;
    
    if (!targetIssueId && editor && diagnosticsManager) {
        // Find issue at cursor position
        const position = editor.selection.active;
        const diagnostic = diagnosticsManager.getDiagnosticAtPosition(
            editor.document.uri,
            position
        );
        if (diagnostic) {
            targetIssueId = diagnostic.id;
        }
    }

    if (targetIssueId) {
        statusBar?.update('❌ Rejecting fix...', true);
        
        try {
            // Send feedback
            await validationClient.sendFeedback({
                issueId: targetIssueId,
                accepted: false
            });
            
            // Remove diagnostic if diagnosticsManager is available
            if (diagnosticsManager && editor) {
                diagnosticsManager.removeDiagnostic(editor.document.uri, targetIssueId);
            }
            
            vscode.window.showInformationMessage('❌ Fix rejected - Issue dismissed');
            statusBar?.update('❌ Fix rejected', false);
            console.log('[AI Validator] Fix rejected by user');
        } catch (error: any) {
            console.error('Error rejecting fix:', error);
            vscode.window.showErrorMessage(`Error rejecting fix: ${error.message || error}`);
            statusBar?.update('❌ Error', false);
        }
    } else {
        vscode.window.showInformationMessage('No issue found at cursor position. Run "Validate File" first, then place cursor on an issue.');
        statusBar?.update('⚠️ No issue found', false);
    }
}

async function configure() {
    const config = vscode.workspace.getConfiguration('aiValidator');
    
    const items = [
        {
            label: 'Set API Key',
            description: 'Configure your AI Validator API key',
            action: async () => {
                const apiKey = await vscode.window.showInputBox({
                    prompt: 'Enter your API key',
                    password: true,
                    value: config.get('apiKey') as string
                });
                
                if (apiKey) {
                    await config.update('apiKey', apiKey, vscode.ConfigurationTarget.Global);
                    vscode.window.showInformationMessage('API key updated');
                }
            }
        },
        {
            label: 'Privacy Mode',
            description: 'Configure privacy settings',
            action: async () => {
                const mode = await vscode.window.showQuickPick([
                    'local-only',
                    'third-party-allowed',
                    'enterprise'
                ], {
                    placeHolder: 'Select privacy mode'
                });
                
                if (mode) {
                    await config.update('privacyMode', mode, vscode.ConfigurationTarget.Global);
                    vscode.window.showInformationMessage(`Privacy mode set to ${mode}`);
                }
            }
        },
        {
            label: 'Auto Validate',
            description: 'Toggle automatic validation on save',
            action: async () => {
                const current = config.get('autoValidate') as boolean;
                await config.update('autoValidate', !current, vscode.ConfigurationTarget.Global);
                vscode.window.showInformationMessage(`Auto validate ${!current ? 'enabled' : 'disabled'}`);
            }
        }
    ];
    
    const selected = await vscode.window.showQuickPick(items, {
        placeHolder: 'Select configuration option'
    });
    
    if (selected) {
        await selected.action();
    }
}

async function sendFeedback(feedback: { issueId: string; accepted: boolean }) {
    try {
        await validationClient?.sendFeedback(feedback);
        vscode.window.showInformationMessage('Feedback sent successfully');
    } catch (error) {
        console.error('Failed to send feedback:', error);
        vscode.window.showErrorMessage('Failed to send feedback');
    }
}

async function suppressRule(ruleInfo: { ruleId?: string; source: string }) {
    try {
        const config = vscode.workspace.getConfiguration('aiValidator');
        const suppressedRules = config.get('suppressedRules', []) as string[];
        const ruleToSuppress = ruleInfo.ruleId || ruleInfo.source;
        
        if (!suppressedRules.includes(ruleToSuppress)) {
            suppressedRules.push(ruleToSuppress);
            await config.update('suppressedRules', suppressedRules, vscode.ConfigurationTarget.Global);
            vscode.window.showInformationMessage(`Rule ${ruleToSuppress} suppressed`);
            
            // FIXED: Don't auto-validate after suppressing rules to prevent duplicate API calls
            // User can manually validate if they want to see updated results
            console.log('[AI Validator] Rule suppressed. Skipping automatic re-validation to prevent duplicate API calls.');
        }
    } catch (error) {
        console.error('Failed to suppress rule:', error);
        vscode.window.showErrorMessage('Failed to suppress rule');
    }
}

async function enableAutoFix() {
    if (!validationClient || !statusBar) {
        vscode.window.showErrorMessage('Extension not fully initialized yet');
        return;
    }
    
    console.log('\n🚀 [VS Code] Enabling auto-fix mode...');
    
    try {
        const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
        console.log('   Workspace folder:', workspaceFolder?.uri.fsPath);
        
        if (!workspaceFolder) {
            console.warn('   ⚠️ No workspace folder open');
            vscode.window.showWarningMessage('No workspace folder open');
            return;
        }

        const watchPaths = [workspaceFolder.uri.fsPath];
        console.log('   Watch paths:', watchPaths);
        console.log('   Making API request to enable auto-fix...');
        
        const response = await validationClient.enableAutoFix(watchPaths);
        console.log('   API Response:', response);
        
        if (response.success) {
            console.log('   ✅ [AIFixEngine] Enabled successfully!');
            autoFixEnabled = true;
            statusBar.update('🤖 AI Fix enabled');
            vscode.window.showInformationMessage('🤖 AIFixEngine enabled! Smart AI will automatically fix code issues.');
            
            // Store auto-fix state
            const config = vscode.workspace.getConfiguration('aiValidator');
            await config.update('autoFixEnabled', true, vscode.ConfigurationTarget.Workspace);
            console.log('   Configuration updated');
        } else {
            console.error('   ❌ API returned failure:', response);
        }
    } catch (error) {
        console.error('[AI Validator] ❌ Failed to enable auto-fix:', error);
        vscode.window.showErrorMessage('Failed to enable auto-fix mode');
    }
}

async function disableAutoFix() {
    if (!validationClient || !statusBar) {
        vscode.window.showErrorMessage('Extension not fully initialized yet');
        return;
    }
    
    try {
        const response = await validationClient.disableAutoFix();
        
        if (response.success) {
            autoFixEnabled = false;
            statusBar.update('🤖 AI Fix disabled');
            vscode.window.showInformationMessage('🤖 AIFixEngine disabled');
            
            // Store auto-fix state
            const config = vscode.workspace.getConfiguration('aiValidator');
            await config.update('autoFixEnabled', false, vscode.ConfigurationTarget.Workspace);
        }
    } catch (error) {
        console.error('[AI Validator] Failed to disable auto-fix:', error);
        vscode.window.showErrorMessage('Failed to disable auto-fix mode');
    }
}

async function toggleAutoFix() {
    const config = vscode.workspace.getConfiguration('aiValidator');
    const isEnabled = config.get('autoFixEnabled') as boolean;
    
    if (isEnabled) {
        await disableAutoFix();
    } else {
        await enableAutoFix();
    }
}

/**
 * Manually trigger AI Fix for the current file
 */
async function fixCurrentFile() {
    if (!validationClient || !diagnosticsManager || !statusBar) {
        vscode.window.showErrorMessage('Extension not fully initialized yet');
        return;
    }
    
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
        vscode.window.showWarningMessage('No active editor');
        return;
    }

    const document = editor.document;
    const filePath = document.fileName;
    
    // Ensure auto-fix is enabled temporarily for this operation
    const wasAutoFixEnabled = autoFixEnabled;
    if (!wasAutoFixEnabled) {
        console.log('[AI Validator] Temporarily enabling auto-fix for manual trigger');
        autoFixEnabled = true;
    }
    
    statusBar.update('🔧 Validating and fixing...', true);
    console.log(`[AIFixEngine] Manual AI Fix triggered for ${filePath}`);
    
    try {
        // Step 1: Validate the file to find issues
        const content = document.getText();
        const validationResult = await validationClient.validateSync({
            content,
            fileName: filePath,
            language: document.languageId,
            source: 'manual'
        });
        
        console.log(`[AI Validator] Found ${validationResult?.issues?.length || 0} issues`);
        
        if (!validationResult?.issues || validationResult.issues.length === 0) {
            vscode.window.showInformationMessage('✅ No issues found in the current file');
            statusBar.update('✅ No issues found', false);
            return;
        }
        
        // Update diagnostics to show issues (use merged for UI)
        diagnosticsManager.setDiagnostics(document.uri, validationResult.issues);
        
        // Step 2: Apply fixes for all fixable issues (use raw unmerged for fixing)
        const issuesForFixes = validationResult.rawIssues || validationResult.issues;
        const fixableIssues = issuesForFixes.filter((issue: any) => issue.suggestedFix);
        
        if (fixableIssues.length === 0) {
            vscode.window.showWarningMessage(`⚠️ Found ${validationResult.issues.length} issues but none have auto-fix available`);
            statusBar.update(`⚠️ ${validationResult.issues.length} issues (no fixes)`, false);
            return;
        }
        
        statusBar.update(`🔧 Applying ${fixableIssues.length} fixes...`, true);
        console.log(`[AI Validator] Applying ${fixableIssues.length} fixes to ${filePath}`);
        
        // Mark file as being fixed to prevent re-triggering
        filesBeingReloaded.add(filePath);
        
        const fixResult = await validationClient.applyFixes(filePath, fixableIssues);
        
        if (fixResult.success || fixResult.data) {
            console.log(`[AI Validator] Successfully applied ${fixableIssues.length} fixes`);
            
            // Wait for file system to update
            await new Promise(resolve => setTimeout(resolve, 200));
            
            // Reload the document to show the fixes
            const uri = vscode.Uri.file(filePath);
            await vscode.commands.executeCommand('workbench.action.files.revert', uri);
            
            // Clear diagnostics and reload flag immediately
            if (diagnosticsManager) {
                diagnosticsManager.clearDiagnostics(document.uri);
            }
            // Clear the flag immediately after reload
            filesBeingReloaded.delete(filePath);
            
            vscode.window.showInformationMessage(`✨ Successfully fixed ${fixableIssues.length} issues in ${document.fileName.split(/[\/]/).pop()}`);
            statusBar.update(`✨ Fixed ${fixableIssues.length} issues`, false);
        } else {
            // Always clear the flag to prevent permanent blocking
            filesBeingReloaded.delete(filePath);
            vscode.window.showErrorMessage(`Failed to apply fixes: ${fixResult.error || 'Unknown error'}`);
            statusBar.update('❌ Fix failed', false);
        }
    } catch (error: any) {
        filesBeingReloaded.delete(filePath);
        console.error('[AI Validator] Error during manual fix:', error);
        vscode.window.showErrorMessage(`Error fixing file: ${error.message}`);
        statusBar.update('❌ Error', false);
    } finally {
        // Restore auto-fix state
        if (!wasAutoFixEnabled) {
            autoFixEnabled = false;
        }
    }
}

/**
 * Show diff preview for fixes
 */
async function showDiffPreview(uri: vscode.Uri, block: any, diagnostics: any[]) {
    const document = await vscode.workspace.openTextDocument(uri);
    const originalText = document.getText(new vscode.Range(block.startLine, 0, block.endLine + 1, 0));
    
    // Build preview with all fixes applied
    let previewText = originalText;
    const fixes = diagnostics
        .filter((d: any) => d.issueData?.suggestedFix)
        .map((d: any) => ({
            range: d.range,
            replacement: d.issueData.suggestedFix.replacement || ''
        }));
    
    // Create a decoration type for deleted text (red strikethrough)
    const deletedDecorationType = vscode.window.createTextEditorDecorationType({
        backgroundColor: 'rgba(255, 0, 0, 0.1)',
        textDecoration: 'line-through',
        color: '#ff0000'
    });
    
    // Create a decoration type for added text (green background)
    const addedDecorationType = vscode.window.createTextEditorDecorationType({
        backgroundColor: 'rgba(0, 255, 0, 0.1)',
        color: '#00ff00',
        fontWeight: 'bold'
    });
    
    // Create a virtual document to show the diff
    const diffContent = `ORIGINAL (will be removed):\n${originalText}\n\nFIXED (will be added):\n${previewText}`;
    
    // Show in a new editor
    const doc = await vscode.workspace.openTextDocument({
        language: document.languageId,
        content: diffContent
    });
    
    const editor = await vscode.window.showTextDocument(doc, vscode.ViewColumn.Beside, true);
    
    // Apply decorations
    const deletedRanges: vscode.DecorationOptions[] = [{
        range: new vscode.Range(1, 0, 1 + originalText.split('\n').length, 0)
    }];
    
    const addedRanges: vscode.DecorationOptions[] = [{
        range: new vscode.Range(
            3 + originalText.split('\n').length,
            0,
            3 + originalText.split('\n').length + previewText.split('\n').length,
            0
        )
    }];
    
    editor.setDecorations(deletedDecorationType, deletedRanges);
    editor.setDecorations(addedDecorationType, addedRanges);
    
    vscode.window.showInformationMessage('Diff preview shown. Close this tab when done.');
}

/**
 * Apply all fixes in a specific range
 */
async function applyAllFixesInRange(uri: vscode.Uri, range: vscode.Range) {
    if (!validationClient || !diagnosticsManager || !statusBar) {
        vscode.window.showErrorMessage('Extension not fully initialized yet');
        return;
    }
    
    const document = await vscode.workspace.openTextDocument(uri);
    const diagnostics = diagnosticsManager.getDiagnostics(uri);
    
    // Filter diagnostics that intersect with the range and have fixes
    const fixableDiagnostics = diagnostics.filter((d: any) => 
        d.range.intersection(range) !== undefined && d.issueData?.suggestedFix
    );
    
    if (fixableDiagnostics.length === 0) {
        vscode.window.showInformationMessage('No fixable issues in the selected range');
        return;
    }
    
    statusBar.update(`🔧 Applying ${fixableDiagnostics.length} fixes...`, true);
    
    try {
        // CRITICAL FIX: Save the document first to ensure disk matches editor
        if (document.isDirty) {
            console.log('[AI Validator] Document has unsaved changes, saving first...');
            await document.save();
            // Wait for file system to sync
            await new Promise(resolve => setTimeout(resolve, 200));
        }
        
        // Mark file as being fixed
        filesBeingReloaded.add(document.fileName);
        
        // Convert diagnostics to issues for the API
        const issues = fixableDiagnostics.map((d: any) => d.issueData);
        
        const result = await validationClient.applyFixes(document.fileName, issues);
        
        if (result.success || result.data) {
            // Wait for file system to update
            await new Promise(resolve => setTimeout(resolve, 500));
            
            // Reload the document
            await vscode.commands.executeCommand('workbench.action.files.revert', uri);
            
            // Clear diagnostics for fixed issues
            setTimeout(() => {
                fixableDiagnostics.forEach((d: any) => {
                    diagnosticsManager!.removeDiagnostic(uri, d.id);
                });
                filesBeingReloaded.delete(document.fileName);
            }, 1000);
            
            vscode.window.showInformationMessage(`✨ Applied ${fixableDiagnostics.length} fixes`);
            statusBar.update(`✨ ${fixableDiagnostics.length} fixes applied`, false);
        } else {
            filesBeingReloaded.delete(document.fileName);
            vscode.window.showErrorMessage(`Failed to apply fixes: ${result.error || 'Unknown error'}`);
            statusBar.update('❌ Fix failed', false);
        }
    } catch (error: any) {
        filesBeingReloaded.delete(document.fileName);
        console.error('[AI Validator] Error applying fixes in range:', error);
        vscode.window.showErrorMessage(`Error: ${error.message}`);
        statusBar.update('❌ Error', false);
    }
}

/**
 * Manually trigger AI Fix for the entire project
 */
async function fixEntireProject() {
    if (!validationClient || !diagnosticsManager || !statusBar) {
        vscode.window.showErrorMessage('Extension not fully initialized yet');
        return;
    }
    
    // Get all workspace folders
    const workspaceFolders = vscode.workspace.workspaceFolders;
    if (!workspaceFolders || workspaceFolders.length === 0) {
        vscode.window.showWarningMessage('No workspace folder open');
        return;
    }
    
    // Ask for confirmation
    const confirm = await vscode.window.showWarningMessage(
        '🚀 This will validate ALL code files in your project and show aggregated results. This may take a while. Continue?',
        'Yes, Validate All',
        'Cancel'
    );

    if (confirm !== 'Yes, Validate All') {
        return;
    }
    
    const progress = vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification,
        title: "AI Validator: Validating Project",
        cancellable: true
    }, async (progress, token) => {
        let filesProcessed = 0;
        const aggregatedIssues: any[] = [];
        const validatorsUsed = new Set<string>();
        const startTime = Date.now();

        const pushPanelUpdate = () => {
            const totalMs = Date.now() - startTime;
            const aggregatedResult: any = {
                issues: aggregatedIssues,
                metadata: {
                    validatorVersion: 'project-scan',
                    executionTime: totalMs,
                    validatorsUsed: Array.from(validatorsUsed),
                    contentLength: 0,
                    fileName: 'workspace',
                    readOnly: true
                },
                readOnly: true,
                summary: {
                    total: aggregatedIssues.length,
                    errors: aggregatedIssues.filter((i: any) => i?.severity === 'critical' || i?.severity === 'major' || i?.severity === 'error').length,
                    warnings: aggregatedIssues.filter((i: any) => i?.severity === 'minor' || i?.severity === 'warning').length,
                    info: aggregatedIssues.filter((i: any) => i?.severity === 'info').length
                }
            };

            if (!panel) {
                panel = new ValidationPanel(extensionUriForPanel ?? vscode.Uri.file(process.cwd()));
            }
            panel.update(aggregatedResult);
        };
        
        // Clear skipped files set at start of scan
        skippedFilesDuringScan.clear();
        
        try {
            // Find all code files in the workspace
            const filePatterns = ['**/*.{js,jsx,ts,tsx,mjs,cjs}', '**/*.{py}', '**/*.{java}', '**/*.{cs}', '**/*.{cpp,c,h,hpp}'];
            const excludePatterns = ['**/node_modules/**', '**/dist/**', '**/build/**', '**/.git/**', '**/vendor/**'];
            
            const allFiles: vscode.Uri[] = [];
            for (const pattern of filePatterns) {
                const files = await vscode.workspace.findFiles(pattern, `{${excludePatterns.join(',')}}`);
                allFiles.push(...files);
            }
            
            if (allFiles.length === 0) {
                vscode.window.showWarningMessage('No code files found in the project');
                return;
            }
            
            console.log(`[AI Validator] Found ${allFiles.length} files to process`);
            if (statusBar) {
                statusBar.update(`🔍 Processing ${allFiles.length} files...`, true);
            }
            
            for (const fileUri of allFiles) {
                if (token.isCancellationRequested) {
                    break;
                }
                
                const fileName = fileUri.fsPath.split(/[\\/]/).pop() || fileUri.fsPath;
                const filePath = fileUri.fsPath;
                
                // Check if this file should be skipped
                if (skippedFilesDuringScan.has(filePath)) {
                    console.log(`[AI Validator] Skipping file: ${fileName}`);
                    continue;
                }
                
                filesProcessed++;
                
                progress.report({ 
                    increment: (100 / allFiles.length),
                    message: `Processing ${fileName} (${filesProcessed}/${allFiles.length})`
                });
                
                // Show skip button notification for long-running files
                let skipButtonShown = false;
                const skipNotificationTimeout = setTimeout(async () => {
                    if (!skipButtonShown) {
                        skipButtonShown = true;
                        const result = await vscode.window.showInformationMessage(
                            `⏳ Processing ${fileName} is taking a while...`,
                            'Skip This File',
                            'Continue'
                        );
                        if (result === 'Skip This File') {
                            skippedFilesDuringScan.add(filePath);
                            console.log(`[AI Validator] User chose to skip: ${fileName}`);
                        }
                    }
                }, 3000); // Show skip button after 3 seconds
                
                try {
                    // Read file content
                    const document = await vscode.workspace.openTextDocument(fileUri);
                    const content = document.getText();
                    
                    // Clear the skip button timeout since file loaded quickly
                    clearTimeout(skipNotificationTimeout);
                    
                    // Skip empty files
                    if (!content.trim()) {
                        continue;
                    }
                    
                    // Check again if file should be skipped (user may have clicked skip while loading)
                    if (skippedFilesDuringScan.has(filePath)) {
                        console.log(`[AI Validator] Skipping file after load: ${fileName}`);
                        continue;
                    }
                    
                    // Validate the file
                    const validationResult = await validationClient!.validateSync({
                        content,
                        fileName: filePath,
                        language: document.languageId,
                        preferences: {
                            maxIssues: -1,
                            privacyMode: (configManager?.get('privacyMode') as string) || 'third-party-allowed',
                            skipArchitectural: true
                        },
                        options: {
                            chunkedMode: true
                        }
                    });
                    
                    // Clear skip button timeout if validation completed quickly
                    clearTimeout(skipNotificationTimeout);
                    skipButtonShown = true; // Prevent showing skip button after completion
                    
                    if (!validationResult?.issues || validationResult.issues.length === 0) {
                        // Skip empty results - no live update
                        continue;
                    }

                    // Collect issues and ensure they have a location + fileName for the panel
                    for (const issue of validationResult.issues) {
                        if (!issue) continue;

                        if (!(issue as any).fileName) {
                            (issue as any).fileName = filePath;
                        }

                        // Ensure line/column exist (panel expects these for navigation)
                        if (issue.line == null && issue.range?.startLine != null) {
                            issue.line = issue.range.startLine;
                        }
                        if (issue.column == null && issue.range?.startCol != null) {
                            issue.column = issue.range.startCol;
                        }
                        if (issue.endLine == null && issue.range?.endLine != null) {
                            issue.endLine = issue.range.endLine;
                        }
                        if (issue.endColumn == null && issue.range?.endCol != null) {
                            issue.endColumn = issue.range.endCol;
                        }

                        aggregatedIssues.push(issue);
                    }

                    const used = (validationResult.metadata as any)?.validatorsUsed;
                    if (Array.isArray(used)) {
                        for (const v of used) validatorsUsed.add(String(v));
                    }
                    
                    // Delay to prevent overwhelming the system
                    await new Promise(resolve => setTimeout(resolve, 100));
                    
                } catch (fileError: any) {
                    // Clear skip button timeout on error
                    clearTimeout(skipNotificationTimeout);

                    // If rate-limited, wait and retry the same file once
                    if (fileError?.status === 429) {
                        const waitMs = Math.min(Number(fileError?.retryAfterMs) || 60_000, 10 * 60_000);
                        console.warn(`[AI Validator] Rate limited while processing ${fileName}. Waiting ${Math.ceil(waitMs / 1000)}s then retrying...`);
                        progress.report({ message: `Rate limited. Waiting ${Math.ceil(waitMs / 1000)}s...` });
                        await new Promise(resolve => setTimeout(resolve, waitMs));

                        try {
                            const document = await vscode.workspace.openTextDocument(fileUri);
                            const content = document.getText();
                            if (!content.trim()) {
                                continue;
                            }
                            if (skippedFilesDuringScan.has(filePath)) {
                                continue;
                            }
                            const retryResult = await validationClient!.validateSync({
                                content,
                                fileName: filePath,
                                language: document.languageId,
                                preferences: {
                                    maxIssues: -1,
                                    privacyMode: (configManager?.get('privacyMode') as string) || 'third-party-allowed',
                                    skipArchitectural: true
                                },
                                options: {
                                    chunkedMode: true
                                }
                            });

                            if (retryResult?.issues && retryResult.issues.length > 0) {
                                for (const issue of retryResult.issues) {
                                    if (!issue) continue;
                                    if (!(issue as any).fileName) {
                                        (issue as any).fileName = filePath;
                                    }
                                    if (issue.line == null && issue.range?.startLine != null) {
                                        issue.line = issue.range.startLine;
                                    }
                                    if (issue.column == null && issue.range?.startCol != null) {
                                        issue.column = issue.range.startCol;
                                    }
                                    if (issue.endLine == null && issue.range?.endLine != null) {
                                        issue.endLine = issue.range.endLine;
                                    }
                                    if (issue.endColumn == null && issue.range?.endCol != null) {
                                        issue.endColumn = issue.range.endCol;
                                    }
                                    aggregatedIssues.push(issue);
                                }
                                const used = (retryResult.metadata as any)?.validatorsUsed;
                                if (Array.isArray(used)) {
                                    for (const v of used) validatorsUsed.add(String(v));
                                }
                            }
                            continue;
                        } catch (retryErr: any) {
                            console.error(`[AI Validator] Retry failed for ${fileName}:`, retryErr?.message || String(retryErr));
                            continue;
                        }
                    }

                    console.error(`[AI Validator] Error processing ${fileName}:`, fileError.message);
                    // Continue with next file
                }
            }

            // Update + show results once at the end (no progressive/live updates)
            pushPanelUpdate();
            (panel as any)?.show();

            // Show summary
            if (aggregatedIssues.length > 0) {
                vscode.window.showInformationMessage(
                    `✅ Project validation complete! Found ${aggregatedIssues.length} issues across ${filesProcessed} files.`
                );
                if (statusBar) {
                    statusBar.update(`✅ ${aggregatedIssues.length} issues (project)`, false);
                }
            } else {
                vscode.window.showInformationMessage(
                    `✅ Project validation complete! No issues found in ${filesProcessed} files.`
                );
                if (statusBar) {
                    statusBar.update('✅ No issues found (project)', false);
                }
            }
            
        } catch (error: any) {
            console.error('[AI Validator] Error during project fix:', error);
            vscode.window.showErrorMessage(`Error validating project: ${error.message}`);
            if (statusBar) {
                statusBar.update('❌ Error', false);
            }
        }
    });
}

/**
 * DISABLED: Simple fallback validation for when server is unavailable
 * This function is noisy and produces many false positives, so it is no longer used.
 */
function detectBasicIssues_DISABLED(content: string, filePath: string): any[] {
    const issues: any[] = [];
    const lines = content.split('\n');
    let issueId = 0;
    
    // Track all declared variables in scope
    const declaredVars = new Set<string>();
    const usedVars = new Set<string>();
    const functionScopes: Map<number, Set<string>> = new Map();
    const asyncFunctions: Map<number, boolean> = new Map();
    let currentFunctionStart = -1;
    
    // Check for React-specific issues
    const isReactFile = filePath.endsWith('.jsx') || filePath.endsWith('.tsx') || 
                        content.includes('import React') || content.includes('from \'react\'');
    
    if (isReactFile) {
        // Check for missing useState import
        if (content.includes('useState(') && !content.includes('import') && !content.includes('useState')) {
            const line = lines.findIndex(l => l.includes('useState('));
            if (line >= 0) {
                issues.push({
                    id: `local-${++issueId}`,
                    type: 'error',
                    severity: 'critical',
                    message: 'useState is not defined - missing import',
                    source: 'local-validator',
                    range: {
                        startLine: 1,
                        startCol: 1,
                        endLine: 1,
                        endCol: 30
                    },
                    suggestedFix: {
                        description: 'Add useState to React import',
                        replacement: 'import React, { useState } from \'react\'',
                        range: {
                            startLine: 1,
                            startCol: 1,
                            endLine: 1,
                            endCol: 30
                        }
                    }
                });
            }
        }
    }
    
    // First pass: collect all declarations
    lines.forEach((line, index) => {
        // Track function declarations and parameters
        const funcMatch = line.match(/(async\s+)?function\s+(\w+)\s*\(([^)]*)\)/);
        const arrowFuncMatch = line.match(/(async\s+)?(\w+)\s*=\s*(async\s+)?\([^)]*\)\s*=>/);
        
        if (funcMatch || arrowFuncMatch) {
            const isAsync = !!(funcMatch && funcMatch[1]) || !!(arrowFuncMatch && (arrowFuncMatch[1] || arrowFuncMatch[3]));
            const funcName = funcMatch ? funcMatch[2] : arrowFuncMatch ? arrowFuncMatch[2] : null;
            const params = funcMatch ? funcMatch[3] : '';
            
            if (funcName) declaredVars.add(funcName);
            currentFunctionStart = index;
            asyncFunctions.set(index, isAsync);
            
            const funcParams = new Set<string>();
            if (params) {
                params.split(',').forEach(p => {
                    const paramName = p.trim().split(/[\s=]/)[0];
                    if (paramName) funcParams.add(paramName);
                });
            }
            functionScopes.set(index, funcParams);
        }
        
        // Track variable declarations
        const varMatches = line.matchAll(/\b(const|let|var)\s+(\w+)/g);
        for (const match of varMatches) {
            declaredVars.add(match[2]);
        }
    });
    
    // Second pass: check for issues
    let insideFunction = false;
    lines.forEach((line, index) => {
        // Track if we're inside a function
        if (line.includes('function') && line.includes('{')) {
            insideFunction = true;
        }
        if (line.trim() === '}' && insideFunction) {
            // Simple heuristic - may exit function
            insideFunction = false;
        }
        
        // Check for illegal top-level return
        if (!insideFunction && line.trim().startsWith('return')) {
            issues.push({
                id: `local-${++issueId}`,
                type: 'error',
                severity: 'critical',
                message: 'Illegal return statement at top level',
                source: 'local-validator',
                range: {
                    startLine: index + 1,
                    startCol: 1,
                    endLine: index + 1,
                    endCol: line.length
                },
                suggestedFix: {
                    replacement: '// ' + line.trim() + ' // REMOVED: Illegal top-level return',
                    range: {
                        startLine: index + 1,
                        startCol: 1,
                        endLine: index + 1,
                        endCol: line.length
                    }
                }
            });
        }
        
        // Check for missing await in async functions
        let currentAsyncFunc = -1;
        for (const [funcLine, isAsync] of asyncFunctions) {
            if (index >= funcLine && isAsync) {
                currentAsyncFunc = funcLine;
            }
        }
        
        if (currentAsyncFunc >= 0) {
            // Check for fetch without await
            if (line.includes('fetch(') && !line.includes('await') && !line.includes('.then(')) {
                const fetchIndex = line.indexOf('fetch(');
                issues.push({
                    id: `local-${++issueId}`,
                    type: 'error',
                    severity: 'critical',
                    message: 'Missing await for fetch() in async function',
                    source: 'local-validator',
                    range: {
                        startLine: index + 1,
                        startCol: fetchIndex + 1,
                        endLine: index + 1,
                        endCol: fetchIndex + 6
                    },
                    suggestedFix: {
                        replacement: line.replace('fetch(', 'await fetch('),
                        range: {
                            startLine: index + 1,
                            startCol: 1,
                            endLine: index + 1,
                            endCol: line.length
                        }
                    }
                });
            }
        }
        
        // Check for eval() - CRITICAL SECURITY ISSUE
        if (line.includes('eval(')) {
            const evalIndex = line.indexOf('eval(');
            issues.push({
                id: `local-${++issueId}`,
                type: 'security',
                severity: 'critical',
                message: 'eval() is a security vulnerability - never use eval!',
                source: 'local-validator',
                range: {
                    startLine: index + 1,
                    startCol: evalIndex + 1,
                    endLine: index + 1,
                    endCol: evalIndex + 5
                },
                suggestedFix: {
                    replacement: '// SECURITY: ' + line.trim() + ' // REMOVED: eval() is dangerous',
                    range: {
                        startLine: index + 1,
                        startCol: 1,
                        endLine: index + 1,
                        endCol: line.length
                    }
                }
            });
        }
        
        // Check for console.log statements after return
        if (index > 0 && lines[index - 1].includes('return') && line.includes('console.log(')) {
            issues.push({
                id: `local-${++issueId}`,
                type: 'error',
                severity: 'critical',
                message: 'Unreachable code after return statement',
                source: 'local-validator',
                range: {
                    startLine: index + 1,
                    startCol: 1,
                    endLine: index + 1,
                    endCol: line.length
                },
                suggestedFix: {
                    description: 'Remove unreachable code',
                    replacement: '',
                    range: {
                        startLine: index + 1,
                        startCol: 1,
                        endLine: index + 1,
                        endCol: line.length
                    }
                }
            });
        }
        
        // Check for var instead of let/const
        if (/\bvar\s+\w+/.test(line)) {
            const varIndex = line.indexOf('var');
            issues.push({
                id: `local-${++issueId}`,
                type: 'best-practice',
                severity: 'minor',
                message: 'Use let or const instead of var',
                source: 'local-validator',
                range: {
                    startLine: index + 1,
                    startCol: varIndex + 1,
                    endLine: index + 1,
                    endCol: line.length
                },
                suggestedFix: {
                    replacement: line.replace(/\bvar\s+/, 'const ').trim(),
                    range: {
                        startLine: index + 1,
                        startCol: 1,
                        endLine: index + 1,
                        endCol: line.length
                    }
                }
            });
        }
        
        // Check for == instead of ===
        if (/[^=!<>]==[^=]/.test(line)) {
            const eqIndex = line.indexOf('==');
            issues.push({
                id: `local-${++issueId}`,
                type: 'best-practice',
                severity: 'minor',
                message: 'Use === instead of ==',
                source: 'local-validator',
                range: {
                    startLine: index + 1,
                    startCol: eqIndex + 1,
                    endLine: index + 1,
                    endCol: eqIndex + 3
                },
                suggestedFix: {
                    replacement: line.replace(/([^=!<>])==([^=])/g, '$1===$2').trim(),
                    range: {
                        startLine: index + 1,
                        startCol: 1,
                        endLine: index + 1,
                        endCol: line.length
                    }
                }
            });
        }
        
        // Check for missing semicolons
        if (line.trim() && !line.trim().endsWith(';') && !line.trim().endsWith('{') && !line.trim().endsWith('}') && !line.includes('//')) {
            const trimmed = line.trim();
            if (trimmed.startsWith('const ') || trimmed.startsWith('let ') || trimmed.startsWith('var ') || 
                trimmed.includes('return ') || trimmed.includes('console.')) {
                issues.push({
                    id: `local-${++issueId}`,
                    type: 'syntax',
                    severity: 'minor',
                    message: 'Missing semicolon',
                    source: 'local-validator',
                    range: {
                        startLine: index + 1,
                        startCol: line.length,
                        endLine: index + 1,
                        endCol: line.length + 1
                    },
                    suggestedFix: {
                        replacement: line.trim() + ';',
                        range: {
                            startLine: index + 1,
                            startCol: 1,
                            endLine: index + 1,
                            endCol: line.length
                        }
                    }
                });
            }
        }
        
        // Check for undefined variables - ONLY in actual code, not comments
        // Skip lines that are pure comments or empty
        const trimmedLine = line.trim();
        if (!trimmedLine || trimmedLine.startsWith('//') || trimmedLine.startsWith('/*') || trimmedLine.startsWith('*')) {
            return; // Skip comment lines and empty lines
        }
        
        // Remove inline comments and strings to avoid false positives
        const codeOnly = line
            .split('//')[0] // Take only the part before // comments
            .replace(/"[^"]*"/g, '""') // Remove string contents
            .replace(/'[^']*'/g, "''") // Remove string contents
            .replace(/`[^`]*`/g, '``'); // Remove template literals
        
        // If nothing left after removing comments, skip
        if (!codeOnly.trim()) {
            return;
        }
        
        // Only check actual variable usage in code
        const varUsagePattern = /\b([a-zA-Z_][a-zA-Z0-9_]*)\b/g;
        let match;
        while ((match = varUsagePattern.exec(codeOnly)) !== null) {
            const varName = match[1];
            const varIndex = match.index;
            
            // Skip if this is a declaration or assignment
            const beforeVar = codeOnly.substring(0, varIndex).trim();
            if (beforeVar.endsWith('const') || beforeVar.endsWith('let') || beforeVar.endsWith('var')) {
                continue;
            }
            
            // Skip if followed by = (assignment)
            const afterVar = codeOnly.substring(varIndex + varName.length).trim();
            if (afterVar.startsWith('=') || afterVar.startsWith(':')) {
                continue;
            }
            
            // Skip keywords, built-ins, and common globals
            const keywords = ['if', 'else', 'return', 'function', 'const', 'let', 'var', 
                            'console', 'true', 'false', 'null', 'undefined', 'this', 
                            'new', 'typeof', 'instanceof', 'in', 'of', 'for', 'while',
                            'do', 'break', 'continue', 'switch', 'case', 'default',
                            'try', 'catch', 'finally', 'throw', 'async', 'await',
                            'class', 'extends', 'super', 'static', 'import', 'export',
                            'from', 'as', 'require', 'module', 'exports', 'eval',
                            'fetch', 'window', 'document', 'global', 'process'];
            if (keywords.includes(varName)) continue;
            
            // Check if variable is in function parameters
            let inFunctionParams = false;
            for (const [funcLine, params] of functionScopes) {
                if (index > funcLine && params.has(varName)) {
                    inFunctionParams = true;
                    break;
                }
            }
            
            // If not declared and not in function params, it's undefined
            if (!declaredVars.has(varName) && !inFunctionParams) {
                issues.push({
                    id: `local-${++issueId}`,
                    type: 'error',
                    severity: 'critical',
                    message: `'${varName}' is not defined`,
                    source: 'local-validator',
                    range: {
                        startLine: index + 1,
                        startCol: varIndex + 1,
                        endLine: index + 1,
                        endCol: varIndex + varName.length + 1
                    },
                    suggestedFix: {
                        replacement: `const ${varName} = undefined; // TODO: Initialize\n${line}`,
                        range: {
                            startLine: index + 1,
                            startCol: 1,
                            endLine: index + 1,
                            endCol: line.length
                        }
                    }
                });
                // Mark as used to avoid duplicate errors for same variable
                declaredVars.add(varName);
            }
        }
    });
    
    return issues;
}

/**
 * Detect AI-generated code and trigger backend AI Fix Engine
 */
async function handleAICodeDetection(
    document: vscode.TextDocument,
    changes: readonly vscode.TextDocumentContentChangeEvent[],
    autoFixIsEnabled: boolean = false,
    isManualValidation: boolean = false
) {
    const filePath = document.fileName;

    if (changes.length === 0 && pendingAIFixFiles.has(filePath)) {
        // Save-triggered run
    } else if (changes.length === 0) {
        return;
    }
    
    // CRITICAL FIX: Check if validation is already running for this file
    if (activeValidations.has(filePath)) {
        console.log(`[AI Validator] Validation already running for ${filePath}, skipping duplicate`);
        return;
    }
    
    // Skip if file is being reloaded after fixes
    if (filesBeingReloaded.has(filePath)) {
        console.log(`[AI Validator] File ${filePath} is being reloaded after fixes, skipping`);
        // Clear the flag after a short delay
        setTimeout(() => filesBeingReloaded.delete(filePath), 2000);
        return;
    }
    
    // Check if this looks like AI-generated code
    const totalChangeSize = changes.reduce((sum, change) => sum + change.text.length, 0);
    const changeCount = changes.length;
    
    // Optimized thresholds for AI detection (including small completions)
    // AI tools can generate as little as 5 lines or 50+ chars
    const isLargeChange = totalChangeSize > 50 || changeCount > 2;
    
    // Check change velocity
    const now = Date.now();
    const lastTime = lastChangeTime.get(filePath) || 0;
    const timeDiff = now - lastTime;
    lastChangeTime.set(filePath, now);
    
    // Rapid change: even small text within 300ms indicates AI (faster detection)
    const isRapidChange = timeDiff < 300 && totalChangeSize > 15;
    
    // Also check for multi-line paste (common with AI tools)
    const isMultiLinePaste = changeCount === 1 && changes[0].text.includes('\n');
    
    // Check for AI-typical patterns in the content
    const hasAIPatterns = changes.some(change => {
        const text = change.text.toLowerCase();
        // Common AI completions: function definitions, comments, multiple statements
        return text.includes('function ') || 
               text.includes('const ') || 
               text.includes('//') || 
               text.includes('/*') ||
               text.includes('{') && text.includes('}') ||
               text.split('\n').length >= 3; // 3+ lines is likely AI
    });
    
    const shouldRunOnSave = changes.length === 0 && pendingAIFixFiles.has(filePath);

    if (shouldRunOnSave || isLargeChange || isRapidChange || isMultiLinePaste || hasAIPatterns) {
        console.log(`\n🤖 [AI Validator] Detected potential AI-generated code in ${filePath}`);
        console.log(`   Change size: ${totalChangeSize} chars`);
        console.log(`   Change count: ${changeCount}`);
        console.log(`   Time diff: ${timeDiff}ms`);
        console.log(`   Multi-line paste: ${isMultiLinePaste}`);
        console.log(`   Auto-fix enabled: ${autoFixIsEnabled}`);
        const reasons = [];
        if (isLargeChange) reasons.push('Large change');
        if (isRapidChange) reasons.push('Rapid change');
        if (isMultiLinePaste) reasons.push('Multi-line paste');
        if (hasAIPatterns) reasons.push('AI patterns detected');
        console.log(`   Detection reason: ${reasons.join(', ')}`);
        
        // Clear existing debounce timer
        if (debounceTimers.has(filePath)) {
            clearTimeout(debounceTimers.get(filePath)!);
            debounceTimers.delete(filePath);
        }
        
        if (!shouldRunOnSave) {
            pendingAIFixFiles.add(filePath);
            statusBar?.update('🤖 AI changes detected (save to fix)', false);
            return;
        }

        pendingAIFixFiles.delete(filePath);

        // Mark as active validation BEFORE setting the timer
        activeValidations.add(filePath);
        
        // Debounce to wait for AI to finish generating (reduced to 1 second for faster response)
        const timer = setTimeout(async () => {
            // Get required components first (must be at the top)
            const client = validationClient;
            const diagManager = diagnosticsManager;
            const bar = statusBar;
            
            if (!client || !diagManager || !bar) {
                console.error('[AI Validator] Components not initialized');
                return;
            }
            
            // Check rate limiting
            const now = Date.now();
            
            // Clean up old attempts outside the window
            validationAttempts = validationAttempts.filter(time => now - time < ATTEMPT_WINDOW);
            
            // Check if we've hit the rate limit (10 successful validations in 1 minute)
            if (validationAttempts.length >= MAX_ATTEMPTS_PER_MINUTE) {
                const oldestAttempt = validationAttempts[0];
                const waitTime = ATTEMPT_WINDOW - (now - oldestAttempt);
                const waitSeconds = Math.ceil(waitTime / 1000);
                console.log(`[AI Validator] Rate limited: ${validationAttempts.length} validations in last minute. Wait ${waitSeconds}s`);
                bar.update(`⏱️ Rate limit (${waitSeconds}s)`, false);
                return;
            }
            
            // Check if manually rate limited (after API errors)
            if (now < rateLimitedUntil) {
                console.log(`[AI Validator] API rate limited until ${new Date(rateLimitedUntil).toLocaleTimeString()}`);
                return;
            }
            
            
            // Simple file cooldown (5 seconds instead of 5 minutes)
            const lastValidation = fileValidationCooldowns.get(filePath) || 0;
            const timeSinceLastValidation = now - lastValidation;
            
            if (timeSinceLastValidation < VALIDATION_COOLDOWN) {
                console.log(`[AI Validator] File cooldown, skipping`);
                return;
            }
            
            if (!autoFixIsEnabled) {
                console.log('[AIFixEngine] 🤖 Suggestions-only mode: validating and showing suggested fixes (no auto-apply)');
            }
            
            bar.update('🔍 Validating AI code...', true);
            console.log(`[AI Validator] Starting validation for ${filePath}`);
            
            try {
                // Step 1: Run validation to detect errors (with shorter timeout)
                const content = document.getText();

                // Race between validation and timeout
                // Use multiple validators to find issues for AI Fix Engine
                const validationPromise = client.validateSync({
                    content,
                    fileName: filePath,
                    language: document.languageId,
                    preferences: {
                        maxIssues: (configManager?.get('maxIssues') as number) || 50,
                        privacyMode: 'local-only', // Keep local for speed
                        validatorsFilter: ['eslint', 'typescript', 'javascript'], // Use multiple validators
                        skipAI: false, // Allow AI validators for better issue detection
                        fixMode: 'targeted', // Request targeted fixes only, not rewrites
                        noRewrite: true // Explicitly prevent full file rewrites
                    }
                });
                
                let validationResult: any;
                try {
                    validationResult = await validationPromise;
                    // Track successful validation attempt
                    validationAttempts.push(now);
                    // Reset rate limit counter on success
                    consecutiveRateLimits = 0;
                    console.log(`[AI Validator] Validation success. Attempts: ${validationAttempts.length}/${MAX_ATTEMPTS_PER_MINUTE} in last minute`);
                } catch (error: any) {
                    // Handle rate limiting
                    if (error?.message?.includes('Rate limit') || error?.status === 429) {
                        consecutiveRateLimits++;
                        const backoffMinutes = Math.min(consecutiveRateLimits * 5, 60); // 5, 10, 15... up to 60 minutes
                        rateLimitedUntil = Date.now() + (backoffMinutes * 60 * 1000);
                        console.warn(`[AI Validator] Rate limited! Backing off for ${backoffMinutes} minutes`);
                        bar.update(`⏳ Rate limited (${backoffMinutes}m)`, false);
                        return;
                    }
                    
                    console.warn('[AI Validator] Validation failed, using simple fallback:', error.message);
                    bar.update('⚠️ Server error, applying simple fixes...', true);
                    
                    // Server unavailable: do not show noisy fallback issues
                    validationResult = {
                        issues: []
                    };
                }
                
                console.log(`[AI Validator] Validation complete. Found ${validationResult?.issues?.length || 0} issues`);
                
                // If no issues found, do not run noisy local fallback
                if (!validationResult?.issues || validationResult.issues.length === 0) {
                    console.log('[AI Validator] No issues from server, skipping local fallback to avoid noise...');
                    // const localIssues = detectBasicIssues(content, filePath);
                    // if (localIssues.length > 0) {
                    //     console.log(`[AI Validator] Local validation found ${localIssues.length} issues`);
                    //     validationResult = { issues: localIssues };
                    // }
                }
                
                if (validationResult && validationResult.issues && validationResult.issues.length > 0) {
                    // Store validation result
                    lastValidationResult = validationResult;

                    // Always push results into UI + diagnostics (even in suggestions-only mode)
                    diagManager.setDiagnostics(document.uri, validationResult.issues);
                    if (panel) {
                        panel.update({
                            ...validationResult,
                            fileName: validationResult.fileName || filePath
                        } as any);
                    }
                    
                    // CRITICAL: Use rawIssues for AI Fix Engine (unmerged, accurate)
                    // Use regular issues for UI display (merged, cleaner)
                    const issuesForFixes = validationResult.rawIssues || validationResult.issues;
                    const fixableIssues = issuesForFixes.filter((issue: any) => issue.suggestedFix);
                    
                    console.log(`[AI Validator] Using ${validationResult.rawIssues ? 'raw unmerged' : 'merged'} issues for fixes`);
                    console.log(`[AI Validator] Total issues: ${issuesForFixes.length}, Fixable: ${fixableIssues.length}`);
                    
                    // IMPORTANT: Check if we should auto-apply fixes
                    // Only auto-apply if explicitly enabled AND not in manual validation mode
                    // AND ensure all validation layers have completed
                    const shouldAutoApply = false;
                    
                    if (fixableIssues.length > 0 && shouldAutoApply) {
                        console.log(`[AI Validator] Auto-applying ${fixableIssues.length} fixes (auto-fix enabled, validation complete)`);
                        console.log(`[AI Validator] Validation layers completed: ${validationResult.layersCompleted || 'all'}`);
                        bar.update(`🤖 Applying ${fixableIssues.length} AI fixes...`, true);
                        
                        // Store original content for potential revert
                        const originalContent = document.getText();
                        const originalLines = originalContent.split('\n');
                        
                        // Mark file as being fixed
                        filesBeingReloaded.add(filePath);
                        
                        // ACTUALLY APPLY THE FIXES (like Windsurf does)
                        // Pass the current content from editor to avoid reading stale disk version
                        const fixResult = await client.applyFixes(filePath, fixableIssues, content);
                        
                        if (fixResult.success || fixResult.data) {
                            console.log(`[AI Validator] Fix result received:`, fixResult);
                            
                            const actualFixed = fixResult.data?.fixesApplied || 0;
                            const attempted = fixResult.data?.fixesAttempted || fixableIssues.length;
                            const skipped = fixResult.data?.fixesSkipped || 0;
                            
                            console.log(`[AI Validator] Fix Summary: ${actualFixed}/${attempted} applied, ${skipped} skipped/blocked`);
                            
                            if (actualFixed === 0) {
                                console.warn(`[AI Validator] WARNING: No fixes were actually applied! AutoFixEngine blocked them.`);
                                bar.update(`⚠️ ${skipped} fixes blocked - check logs`, false);
                                filesBeingReloaded.delete(filePath);
                                return; // Don't proceed if nothing was fixed
                            }
                            
                            // Wait longer for file system to update (increased from 500ms to 1500ms)
                            console.log('[AI Validator] Waiting for file system to update...');
                            await new Promise(resolve => setTimeout(resolve, 1500));
                            
                            // Force VS Code to reload from disk
                            console.log('[AI Validator] Reloading document from disk...');
                            await vscode.commands.executeCommand('workbench.action.files.revert', document.uri);
                            
                            // Wait a bit more for the reload to complete
                            await new Promise(resolve => setTimeout(resolve, 500));
                            
                            // Get the new content after fixes
                            const newDocument = await vscode.workspace.openTextDocument(document.uri);
                            const newContent = newDocument.getText();
                            const newLines = newContent.split('\n');
                            
                            // Log content comparison for debugging
                            console.log(`[AI Validator] Original content length: ${originalContent.length}`);
                            console.log(`[AI Validator] New content length: ${newContent.length}`);
                            console.log(`[AI Validator] Content changed: ${originalContent !== newContent}`);
                            
                            // Prepare line changes for diff display - ONLY for lines that were actually fixed
                            const lineChanges: any[] = [];
                            
                            // Get line numbers that were actually fixed (from the issues)
                            const fixedLineNumbers = new Set<number>();
                            for (const issue of fixableIssues) {
                                const lineNum = issue.range?.startLine || issue.line || 0;
                                // Add line number (adjust for 0-indexed if needed)
                                const adjustedLine = lineNum > 0 ? lineNum - 1 : lineNum;
                                fixedLineNumbers.add(adjustedLine);
                                
                                // Also check if issue spans multiple lines
                                const endLine = issue.range?.endLine || issue.endLine;
                                if (endLine && endLine > lineNum) {
                                    for (let i = lineNum; i <= endLine; i++) {
                                        fixedLineNumbers.add(i > 0 ? i - 1 : i);
                                    }
                                }
                            }
                            
                            console.log(`[AI Validator] Fixed line numbers:`, Array.from(fixedLineNumbers));
                            
                            // Only include lines that were actually in the fix list AND changed
                            for (const lineNum of fixedLineNumbers) {
                                const oldLine = originalLines[lineNum] || '';
                                const newLine = newLines[lineNum] || '';
                                
                                if (oldLine !== newLine) {
                                    lineChanges.push({
                                        lineNumber: lineNum,
                                        originalText: oldLine,
                                        newText: newLine,
                                        applied: true
                                    });
                                }
                            }
                            
                            // Check if content actually changed
                            if (originalContent === newContent) {
                                console.warn('[AI Validator] WARNING: File content did not change after applying fixes!');
                                console.warn('[AI Validator] This might indicate the fixes were not written to disk.');
                                bar.update(`⚠️ Fixes may not have been applied`, false);
                            } else {
                                console.log(`[AI Validator] Content successfully changed, ${lineChanges.length} lines modified`);
                                const fixMsg = skipped > 0 
                                    ? `✅ ${actualFixed} fixes applied (${skipped} blocked)`
                                    : `✅ ${actualFixed} fixes applied`;
                                bar.update(fixMsg, false);
                                
                                // CRITICAL: Clear diagnostics to prevent FixCodeLensProvider from showing buttons
                                // for already-fixed issues. InlineCodeLensProvider will show Accept/Revert buttons.
                                console.log('[AI Validator] Clearing diagnostics for fixed issues');
                                diagManager.clearDiagnostics(document.uri);
                            }
                            
                            // Show diff by default (can be disabled in config)
                            const showDiff = configManager?.get('showDiffAfterFix') !== false; // Default to true
                            if (showDiff && lineChanges.length > 0 && inlineDiffProvider && inlineCodeLensProvider) {
                                try {
                                    // Show diff with option to REVERT (like Windsurf)
                                    await inlineDiffProvider.showAppliedDiff(newDocument, lineChanges, originalContent);
                                    
                                    // Trigger CodeLens refresh to show Accept/Reject buttons
                                    inlineCodeLensProvider.refresh();
                                    
                                    // Use actual fix count, not line count
                                    bar.update(`✅ ${actualFixed} fixes applied (Accept/Revert)`, false);
                                } catch (diffError) {
                                    console.warn('[AIFixEngine] Could not show diff:', diffError);
                                    // Continue without diff display
                                }
                            }
                            
                            // Clear reload flag after a delay
                            setTimeout(() => filesBeingReloaded.delete(filePath), 2000);
                        } else {
                            console.error('[AI Validator] Failed to apply fixes');
                            bar.update('❌ Failed to apply fixes', false);
                            filesBeingReloaded.delete(filePath);
                        }
                    } else if (fixableIssues.length > 0) {
                        // Show diagnostics with available fixes (user can manually apply via CodeLens)
                        const reason = !autoFixIsEnabled ? 'auto-fix disabled' : 
                                      isManualValidation ? 'manual validation' : 
                                      validationResult.validationComplete === false ? 'validation still in progress' : 
                                      'user decision required';
                        console.log(`[AI Validator] ${fixableIssues.length} fixes available - showing diagnostics (${reason})`);
                        bar.update(`🔍 ${fixableIssues.length} fixes available (click to apply)`, false);
                        
                        // Store the fixable issues for manual application later
                        if (!isManualValidation && validationResult.validationComplete === false) {
                            console.log('[AI Validator] WARNING: Validation still in progress, fixes will be available after all layers complete');
                        }
                    } else {
                        console.log('[AI Validator] No fixable issues found');
                        diagManager.setDiagnostics(document.uri, validationResult.issues);
                        bar.update(`⚠️ ${validationResult.issues.length} issues (no auto-fix available)`, false);
                    }
                } else {
                    console.log('[AI Validator] No issues found in AI-generated code');
                    bar.update('✅ No issues found', false);
                }
            } catch (error) {
                console.error('[AI Validator] Error during validation/fixing:', error);
                bar.update('❌ Validation failed', false);
            } finally {
                activeValidations.delete(filePath);
                // Set cooldown to prevent immediate re-validation after file reload
                fileValidationCooldowns.set(filePath, Date.now());
            }
        }, 1000); // Wait 1 second for AI to finish (faster response)
        
        debounceTimers.set(filePath, timer);
    }
}

export function deactivate() {
    // Clear all timers
    debounceTimers.forEach(timer => clearTimeout(timer));
    debounceTimers.clear();
    // Disable auto-fix on deactivation
    validationClient?.disableAutoFix().catch((err: any) => 
        console.error('Failed to disable auto-fix on deactivation:', err)
    );
    
    diagnosticsManager?.dispose();
    panel?.dispose();
    statusBar?.dispose();
    validationClient?.disconnectWebSocket();
}
