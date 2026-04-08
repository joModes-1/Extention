import * as vscode from 'vscode';
import * as crypto from 'crypto';
import * as path from 'path';
import * as fs from 'fs';
import EventSource from 'eventsource';
import { DiagnosticsManager } from './diagnostics/DiagnosticsManager';
import { StatusBarManager } from './ui/StatusBarManager';
import { ValidationPanel } from './panel/ValidationPanel';
import { ConfigurationManager } from './config/ConfigurationManager';
import { ValidationClient } from './client/ValidationClient';
import { AuthManager } from './auth/AuthManager';
import { SidebarViewProvider } from './ui/SidebarViewProvider';
import { ClineIncrementalValidator } from './incremental/ClineIncrementalValidator';
import { Issue, ValidationResult } from './types/shared';
import { ExtensionMemoryManager } from './memory/ExtensionMemoryManager';

// Lazy-loaded components
let validationClient: ValidationClient | undefined;
let diagnosticsManager: DiagnosticsManager | undefined;
let lastValidationResult: unknown = null;
let configManager: ConfigurationManager | undefined;
let isInitialized = false;
let initPromise: Promise<void> | undefined;
let statusBar: StatusBarManager | undefined;
let panel: ValidationPanel | undefined;
let extensionUriForPanel: vscode.Uri | undefined;
let authManager: AuthManager | undefined;
let sidebarProvider: SidebarViewProvider | undefined;
let clineIncrementalValidator: ClineIncrementalValidator | undefined;
let memoryManager: ExtensionMemoryManager | undefined;

// Streaming validation state flags (prevent duplicate clicks)
let isDiscoveryRunning = false;
let isValidationRunning = false;

// Timeout utility to prevent hanging
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
    return Promise.race([
        promise,
        new Promise<T>((_, reject) => 
            setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
        )
    ]);
}
let lastValidatedHash: Map<string, string> = new Map();
let validationInProgress = false;
let queuedValidation: (() => Promise<void>) | null = null;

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
    
    // Wrap initialization with timeout to prevent hanging
    initPromise = withTimeout(
        doInitialize(context),
        30000, // 30 second timeout
        'Extension initialization'
    ).catch((error) => {
        console.error('AI Validator: Initialization timed out or failed:', error);
        // Mark as initialized anyway to prevent repeated attempts
        isInitialized = true;
        // Show error in status bar if available
        if (!statusBar) {
            statusBar = new StatusBarManager();
        }
        statusBar.showLoginPrompt(configManager?.get('apiUrl') as string);
    });
    return initPromise;
}

async function doInitialize(context: vscode.ExtensionContext): Promise<void> {
    try {
        console.log('AI Validator: Starting lazy initialization...');
        
        // Initialize components
        if (!configManager) {
            configManager = new ConfigurationManager();
        }
        const apiUrl = configManager.get('apiUrl') as string;
        
        console.log('AI Validator: Initializing components with API URL:', apiUrl);
        
        // Initialize AuthManager and check authentication
        authManager = new AuthManager(context, apiUrl);
        const isAuthenticated = await authManager.isAuthenticated();
        
        if (!validationClient) {
            validationClient = new ValidationClient(configManager);
        }
        
        // If authenticated, set up auth manager for validation client
        if (isAuthenticated) {
            validationClient.setAuthManager(authManager);
        }
        
        diagnosticsManager = new DiagnosticsManager();
        statusBar = new StatusBarManager();
        clineIncrementalValidator = new ClineIncrementalValidator(diagnosticsManager.getCollection(), context);
        memoryManager = new ExtensionMemoryManager(context);
        
        // Ensure sidebar is registered early if not already
        if (!sidebarProvider) {
            console.log('AI Validator: Registering sidebar provider during initialization');
            sidebarProvider = new SidebarViewProvider(context.extensionUri, validationClient, authManager);
            context.subscriptions.push(
                vscode.window.registerWebviewViewProvider(
                    SidebarViewProvider.viewType,
                    sidebarProvider
                )
            );
        }
        
        // Update status bar based on auth state
        if (!isAuthenticated) {
            statusBar.showLoginPrompt(apiUrl);
        } else {
            const user = authManager.getCurrentUser();
            statusBar.showAuthenticated(user?.email || 'Ready');
        }
        
        // Defer heavy UI components initialization
        setTimeout(() => {
            if (!panel) {
                panel = new ValidationPanel(context.extensionUri);
            }
            context.subscriptions.push(
                vscode.workspace.onDidSaveTextDocument(async (document: vscode.TextDocument) => {
                    await ensureInitialized(context);
                    const enabled = Boolean(configManager?.get('autoValidate'));
                    if (!enabled) {
                        return;
                    }
                    await validateFile(document, { appendToHistory: true });
                })
            );
        }, 2000);
        
        // Connect to WebSocket in background (non-blocking) only if authenticated
        if (isAuthenticated) {
            setTimeout(() => {
                validationClient?.connectWebSocket();
            }, 500);
        }
        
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

async function validateCustomFiles(filePaths: string) {
    if (!validationClient || !diagnosticsManager || !statusBar) {
        vscode.window.showErrorMessage('Extension not fully initialized yet');
        return;
    }

    const vc = validationClient;
    const dm = diagnosticsManager;
    const sb = statusBar;

    const paths = filePaths.split(',').map(p => p.trim()).filter(p => p.length > 0);
    if (paths.length === 0) {
        vscode.window.showWarningMessage('No file paths provided');
        return;
    }

    const aggregatedIssues: Issue[] = [];
    let validatedCount = 0;

    await vscode.window.withProgress(
        {
            location: vscode.ProgressLocation.Notification,
            title: 'AI Validator: Validate Custom Files',
            cancellable: true
        },
        async (progress, token) => {
            const total = paths.length;
            sb.update(`Validating files... 0/${total}`, true);
            progress.report({ message: `Validated 0 / ${total}` });

            for (const filePath of paths) {
                if (token.isCancellationRequested) break;

                let fullPath = filePath;
                if (!path.isAbsolute(filePath) && vscode.workspace.workspaceFolders?.[0]) {
                    fullPath = path.join(vscode.workspace.workspaceFolders[0].uri.fsPath, filePath);
                }

                if (!fs.existsSync(fullPath)) {
                    console.warn('[AI Validator] File not found:', fullPath);
                    validatedCount += 1;
                    continue;
                }

                try {
                    const content = fs.readFileSync(fullPath, 'utf-8');
                    const ext = path.extname(fullPath).slice(1);
                    const languageId = ext === 'ts' ? 'typescript' : ext === 'tsx' ? 'typescriptreact' : ext === 'js' ? 'javascript' : ext === 'jsx' ? 'javascriptreact' : ext === 'py' ? 'python' : ext;

                    const result = await vc.validateSync({
                        content,
                        fileName: fullPath,
                        language: languageId,
                        preferences: {
                            maxIssues: (configManager?.get('maxIssues') as number) || 100,
                            privacyMode: (configManager?.get('privacyMode') as string) || 'local-first',
                            skipArchitectural: true
                        }
                    });

                    validatedCount += 1;
                    const issues = (result?.issues || []).map((i: any) => ({ ...i, fileName: i?.fileName || fullPath }));
                    aggregatedIssues.push(...(issues as any));

                    if (result?.issues?.length) {
                        dm.setDiagnostics(vscode.Uri.file(fullPath), result.issues);
                    }

                    sb.update(`Validating files... ${validatedCount}/${total}`, true);
                    progress.report({ message: `Validated ${validatedCount} / ${total}`, increment: (100 / total) });
                } catch (err) {
                    console.error('[AI Validator] Validation failed for', fullPath, err);
                    validatedCount += 1;
                }
            }
        }
    );

    if (aggregatedIssues.length > 0) {
        sidebarProvider?.update({ issues: aggregatedIssues, rawIssues: [], metadata: { validatorVersion: '1.0', executionTime: 0, validatorsUsed: ['ai-validator'] } }, { appendToHistory: true });
    }

    const count = aggregatedIssues.length;
    if (count === 0) {
        statusBar.update('✓ No issues', false);
        vscode.window.showInformationMessage(`Validated ${validatedCount} files. No issues found.`);
    } else {
        statusBar.update(`${count} issues found`, false);
        vscode.window.showInformationMessage(`Validated ${validatedCount} files. Found ${count} issues.`);
    }
}

export function activate(context: vscode.ExtensionContext) {
    try {
        console.log('AI Validator extension activating (fast mode)');
        
        extensionUriForPanel = context.extensionUri;
        
        // Ensure sidebar view provider has a client early (so the view can render immediately)
        if (!configManager) {
            configManager = new ConfigurationManager();
        }
        if (!validationClient) {
            validationClient = new ValidationClient(configManager);
        }

        // Register sidebar view provider with auth manager
        if (!authManager) {
            authManager = new AuthManager(context, configManager.get('apiUrl') as string);
        }
        if (!sidebarProvider) {
            console.log('AI Validator: Registering sidebar provider in activate');
            sidebarProvider = new SidebarViewProvider(context.extensionUri, validationClient, authManager);
            context.subscriptions.push(
                vscode.window.registerWebviewViewProvider(
                    SidebarViewProvider.viewType,
                    sidebarProvider
                )
            );
        }
        
        // Register URI handler for OAuth callback
        context.subscriptions.push(
            vscode.window.registerUriHandler({
                handleUri(uri: vscode.Uri) {
                    console.log('[AI Validator] Received URI:', uri.toString());
                    
                    if (uri.authority === 'ai-validator.villa-code' && uri.path === '/login') {
                        const query = new URLSearchParams(uri.query);
                        const accessToken = query.get('accessToken');
                        const refreshToken = query.get('refreshToken');
                        const email = query.get('email');
                        const userId = query.get('userId');
                        
                        if (accessToken && refreshToken) {
                            // Store tokens
                            context.secrets.store('aiValidator.accessToken', accessToken);
                            context.secrets.store('aiValidator.refreshToken', refreshToken);
                            
                            // Update validation client if initialized
                            if (validationClient && authManager) {
                                validationClient.setAuthManager(authManager);
                            }
                            
                            // Update status bar
                            if (statusBar && email) {
                                statusBar.showAuthenticated(email);
                            }
                            
                            vscode.window.showInformationMessage(`Welcome ${email || 'back'}! AI Validator is now authenticated.`);
                            
                            // Trigger initialization if not done
                            if (!isInitialized && !initPromise) {
                                ensureInitialized(context).catch(console.error);
                            }
                        } else {
                            vscode.window.showErrorMessage('Login failed: Missing tokens from URI');
                        }
                    }
                }
            })
        );
        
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
            vscode.commands.registerCommand('aiValidator.refreshAuth', async () => {
                await ensureInitialized(context);
                return refreshAuthStatus();
            }),
            vscode.commands.registerCommand('aiValidator.validateFile', async () => {
                await ensureInitialized(context);
                return validateFile();
            }),
            vscode.commands.registerCommand('aiValidator.validateWorkspace', async () => {
                await ensureInitialized(context);
                return validateWorkspace();
            }),
            vscode.commands.registerCommand('aiValidator.validateCustomFiles', async (filePaths: string) => {
                await ensureInitialized(context);
                return validateCustomFiles(filePaths);
            }),
            vscode.commands.registerCommand('aiValidator.openPanel', async () => {
                await ensureInitialized(context);
                sidebarProvider?.show(false);
            }),
            vscode.commands.registerCommand('aiValidator.debugPanel', async () => {
                await ensureInitialized(context);
                const fakeResult: ValidationResult = {
                    issues: [
                        {
                            id: 'debug-critical',
                            severity: 'critical',
                            message: 'Debug critical issue',
                            source: 'debug',
                            line: 1,
                            column: 1,
                            validator: 'debug',
                            range: { startLine: 1, startCol: 1, endLine: 1, endCol: 1 }
                        },
                        {
                            id: 'debug-major',
                            severity: 'major',
                            message: 'Debug major issue',
                            source: 'debug',
                            line: 2,
                            column: 1,
                            validator: 'debug',
                            range: { startLine: 2, startCol: 1, endLine: 2, endCol: 1 }
                        },
                        {
                            id: 'debug-minor',
                            severity: 'minor',
                            message: 'Debug minor issue',
                            source: 'debug',
                            line: 3,
                            column: 1,
                            validator: 'debug',
                            range: { startLine: 3, startCol: 1, endLine: 3, endCol: 1 }
                        },
                        {
                            id: 'debug-info',
                            severity: 'info',
                            message: 'Debug info issue',
                            source: 'debug',
                            line: 4,
                            column: 1,
                            validator: 'debug',
                            range: { startLine: 4, startCol: 1, endLine: 4, endCol: 1 }
                        }
                    ],
                    rawIssues: [],
                    metadata: {
                        validatorVersion: 'debug',
                        executionTime: 0,
                        validatorsUsed: ['debug']
                    }
                };

                console.log('[AI Validator] debugPanel sending fakeResult:', fakeResult);
                sidebarProvider?.update(fakeResult, { appendToHistory: false });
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
            vscode.commands.registerCommand('aiValidator.login', async () => {
                await ensureInitialized(context);
                if (!authManager) {
                    vscode.window.showErrorMessage('Extension not initialized');
                    return;
                }
                // Check if already logged in
                const isAuthenticated = await authManager.isAuthenticated();
                if (isAuthenticated) {
                    const user = authManager.getCurrentUser();
                    vscode.window.showInformationMessage(`Already logged in as ${user?.email || 'user'}`);
                    return;
                }
                // Open browser login
                return refreshAuthStatus();
            }),
            vscode.commands.registerCommand('aiValidator.logout', async () => {
                await ensureInitialized(context);
                if (!authManager) {
                    vscode.window.showErrorMessage('Extension not initialized');
                    return;
                }
                await authManager.logout();
                validationClient?.clearAuthManager();
                statusBar?.showLoginPrompt(configManager?.get('apiUrl') as string);
            }),
            // Memory/Checkpoint commands
            vscode.commands.registerCommand('aiValidator.memory.timeline', async () => {
                await ensureInitialized(context);
                if (!memoryManager) {
                    vscode.window.showErrorMessage('Memory manager not initialized');
                    return;
                }
                const editor = vscode.window.activeTextEditor;
                const filePath = editor?.document.fileName;
                const timeline = memoryManager.getTimeline(filePath);
                
                if (timeline.length === 0) {
                    vscode.window.showInformationMessage('No validation history found' + (filePath ? ` for ${path.basename(filePath)}` : ''));
                    return;
                }
                
                const items = timeline.slice(0, 20).map(entry => ({
                    label: `${new Date(entry.timestamp).toLocaleString()}`,
                    description: `${entry.validationResult?.issues?.length || 0} issues`,
                    detail: entry.hasFixes ? 'Has AI fixes' : entry.restored ? 'Restored' : 'Validated',
                    entry
                }));
                
                const selected = await vscode.window.showQuickPick(items, {
                    placeHolder: 'Select validation to view diff or restore'
                });
                
                if (selected?.entry.snapshot) {
                    const action = await vscode.window.showQuickPick([
                        { label: 'View Diff', action: 'diff' },
                        { label: 'Restore Original', action: 'restore' }
                    ], { placeHolder: 'Select action' });
                    
                    if (action?.action === 'diff') {
                        await memoryManager.showDiff(selected.entry.snapshot.timestamp);
                    } else if (action?.action === 'restore') {
                        await memoryManager.restoreSnapshot(selected.entry.snapshot.timestamp);
                    }
                }
            }),
            vscode.commands.registerCommand('aiValidator.memory.restore', async () => {
                await ensureInitialized(context);
                if (!memoryManager) {
                    vscode.window.showErrorMessage('Memory manager not initialized');
                    return;
                }
                const editor = vscode.window.activeTextEditor;
                const filePath = editor?.document.fileName;
                const snapshots = memoryManager.getSnapshots(filePath);
                
                if (snapshots.length === 0) {
                    vscode.window.showInformationMessage('No snapshots found' + (filePath ? ` for ${path.basename(filePath)}` : ''));
                    return;
                }
                
                const items = snapshots.map(s => ({
                    label: `${new Date(s.timestamp).toLocaleString()}`,
                    description: `${s.issuesFound} issues found`,
                    timestamp: s.timestamp
                }));
                
                const selected = await vscode.window.showQuickPick(items, {
                    placeHolder: 'Select snapshot to restore'
                });
                
                if (selected) {
                    await memoryManager.restoreSnapshot(selected.timestamp);
                }
            }),
            vscode.commands.registerCommand('aiValidator.memory.stats', async () => {
                await ensureInitialized(context);
                const stats = memoryManager?.getStats();
                if (stats) {
                    vscode.window.showInformationMessage(
                        `Memory: ${stats.validations} validations, ${stats.snapshots} snapshots, ${stats.files} files tracked`
                    );
                }
            })
        ];
        
        commands.forEach(cmd => context.subscriptions.push(cmd));
        
        // Quick activation complete
        console.log('AI Validator extension activated (commands registered)');
        
        // No fix/auto-fix providers are registered (read-only validation mode)
    } catch (error) {
        console.error('AI Validator: Activation failed:', error);
        vscode.window.showErrorMessage(`Villa Code failed to activate: ${error}`);
    }
}

async function validateSelection() {
    console.log('[VillaExtension] validateSelection() called');
    
    if (!validationClient || !diagnosticsManager || !statusBar) {
        console.error('[VillaExtension] Extension not fully initialized yet');
        vscode.window.showErrorMessage('Extension not fully initialized yet');
        return;
    }
    
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
        console.warn('[VillaExtension] No active editor');
        vscode.window.showWarningMessage('No active editor');
        return;
    }
    
    const document = editor.document;
    const content = document.getText();
    const fileName = document.fileName;
    const language = document.languageId;
    
    console.log(`[VillaExtension] Validating file: ${fileName} (${language})`);
    console.log(`[VillaExtension] Content length: ${content.length} chars`);
    
    // Get selection if any
    const selection = editor.selection;
    let validationContent = content;
    let selectionRanges: Array<{start: number; end: number}> | undefined;
    let validationScope: 'full_file' | 'selection' = 'full_file';
    let selectionLineRange: { startLine: number; endLine: number } | undefined;
    
    if (!selection.isEmpty) {
        validationContent = document.getText(selection);
        validationScope = 'selection';
        selectionRanges = [{
            start: document.offsetAt(selection.start),
            end: document.offsetAt(selection.end)
        }];
        selectionLineRange = {
            startLine: selection.start.line + 1,
            endLine: selection.end.line + 1
        };
        console.log(`[VillaExtension] Selection mode: lines ${selectionLineRange.startLine}-${selectionLineRange.endLine}`);
    } else {
        console.log('[VillaExtension] Full file mode');
    }
    
    statusBar.update('Validating...', true);
    
    try {
        console.log('[VillaExtension] Calling validationClient.validateSync...');
        const result = await validationClient.validateSync({
            content: validationContent,
            fileName,
            language,
            preferences: {
                maxIssues: configManager?.get('maxIssues') as number || 100,
                privacyMode: configManager?.get('privacyMode') as string || 'local-first',
                skipArchitectural: true
            },
            validationScope,
            selectionLineRange,
            selectionRanges
        });
        
        console.log(`[VillaExtension] Validation complete: ${result?.issues?.length || 0} issues found`);
        
        if (result) {
            // Store the validation result for Apply Fix and Dismiss buttons
            lastValidationResult = result;
            
            diagnosticsManager.setDiagnostics(document.uri, result.issues || []);
            
            sidebarProvider?.update(result, { appendToHistory: false });
            
            const issueCount = result.issues?.length || 0;
            if (issueCount === 0) {
                statusBar.update('✓ No issues', false);
                vscode.window.showInformationMessage('No issues found');
            } else {
                const counts = result.issues.reduce(
                    (acc: {critical: number; major: number; minor: number}, issue: {severity?: string}) => {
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
        console.error('[VillaExtension] Validation error:', error);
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
                errorMessage = 'Session expired or account deleted. Please login again.';
                // Auto-logout when 401 received
                if (authManager) {
                    await authManager.logout();
                    validationClient?.clearAuthManager();
                    statusBar?.showLoginPrompt(configManager?.get('apiUrl') as string);
                }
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

async function validateFile(
    targetDocument?: vscode.TextDocument,
    options?: { appendToHistory?: boolean }
) {
    console.log('[VillaExtension] validateFile() called');
    
    if (!validationClient || !diagnosticsManager || !statusBar) {
        console.error('[VillaExtension] Extension not fully initialized yet');
        vscode.window.showErrorMessage('Extension not fully initialized yet');
        return;
    }
    
    const editor = vscode.window.activeTextEditor;
    const document = targetDocument ?? editor?.document;
    if (!document) {
        console.warn('[VillaExtension] No active editor');
        vscode.window.showWarningMessage('No active editor');
        return;
    }

    const filePath = document.fileName;
    const contentHash = hashText(document.getText());
    
    console.log(`[VillaExtension] Validating file: ${filePath}`);
    console.log(`[VillaExtension] Content hash: ${contentHash}`);
    
    statusBar.update('Validating...', true);

    try {
        await runSingleFlight(async () => {
            console.log('[VillaExtension] Running validation...');
            
            // Use incremental validation if we have previous content for this file
            let result: ValidationResult;
            
            if (clineIncrementalValidator) {
                console.log('[VillaExtension] Using Cline incremental validation');
                result = await clineIncrementalValidator.validate(
                    document,
                    async (content: string, filePath: string, lineRanges?: Array<{startLine: number, endLine: number}>) => {
                        console.log(`[VillaExtension] Validation callback, content length: ${content.length}`);
                        if (lineRanges) {
                            console.log(`[VillaExtension] Partial validation with ${lineRanges.length} range(s)`);
                        }
                        
                        // Build validation request
                        const validationRequest: any = {
                            content: content,
                            fileName: filePath,
                            language: document.languageId,
                            preferences: {
                                maxIssues: configManager?.get('maxIssues') as number || 100,
                                privacyMode: configManager?.get('privacyMode') as string || 'local-first',
                                skipArchitectural: true
                            }
                        };
                        
                        // Add line ranges for partial validation if provided
                        if (lineRanges && lineRanges.length > 0) {
                            // Use the first range for now (API supports single range)
                            // Or combine multiple ranges into one
                            const minStart = Math.min(...lineRanges.map(r => r.startLine));
                            const maxEnd = Math.max(...lineRanges.map(r => r.endLine));
                            validationRequest.selectionLineRange = {
                                startLine: minStart,
                                endLine: maxEnd
                            };
                            console.log(`[VillaExtension] Sending partial validation for lines ${minStart}-${maxEnd}`);
                        }
                        
                        const partialResult = await validationClient!.validateSync(validationRequest);
                        return partialResult;
                    }
                );
            } else {
                console.log('[VillaExtension] Using full validation (no Cline incremental validator)');
                // Fallback to full validation if incremental validator not initialized
                result = await validationClient!.validateSync({
                    content: document.getText(),
                    fileName: filePath,
                    language: document.languageId,
                    preferences: {
                        maxIssues: configManager?.get('maxIssues') as number || 100,
                        privacyMode: configManager?.get('privacyMode') as string || 'local-first',
                        skipArchitectural: true
                    }
                });
            }

            console.log(`[VillaExtension] Validation complete: ${result?.issues?.length || 0} issues found`);

            // Check if result and issues exist
            if (!result || !result.issues) {
                console.warn('[VillaExtension] No validation results received');
                vscode.window.showWarningMessage('No validation results received');
                statusBar!.update('No issues', false);
                return;
            }

            // Store the validation result for Apply Fix and Dismiss buttons
            lastValidationResult = result;

            // Record in memory timeline
            memoryManager?.recordValidation(document, result);

            // Update diagnostics to show squiggly lines in editor
            diagnosticsManager!.setDiagnostics(document.uri, result.issues);
            
            // Always create/update and show panel with results
            sidebarProvider?.update(result, { appendToHistory: Boolean(options?.appendToHistory) });
            
            // Show a message about the results
            const fixableCount = result.issues.filter((i: {suggestedFix?: unknown}) => i.suggestedFix).length;
            console.log(`[VillaExtension] Fixable issues: ${fixableCount}`);
            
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
        console.error('[VillaExtension] Validation error:', error);
        // Better error handling with specific messages
        let errorMessage = 'Validation failed';
        
        if (error.code === 'ECONNREFUSED') {
            errorMessage = 'Cannot connect to API server. Please ensure the server is running on ' + (configManager?.get('apiUrl') as string || 'http://localhost:3000');
        } else if (error.response) {
            // The request was made and the server responded with error
            const status = error.response.status;
            const data = error.response.data;
            
            if (status === 401) {
                errorMessage = 'Session expired or account deleted. Please login again.';
                // Auto-logout when 401 received
                if (authManager) {
                    await authManager.logout();
                    validationClient?.clearAuthManager();
                    statusBar?.showLoginPrompt(configManager?.get('apiUrl') as string);
                }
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

async function validateWorkspace() {
    if (!validationClient || !diagnosticsManager || !statusBar || !configManager) {
        vscode.window.showErrorMessage('Extension not fully initialized yet');
        return;
    }

    const vc = validationClient;
    const dm = diagnosticsManager;
    const sb = statusBar;

    const folders = vscode.workspace.workspaceFolders;
    if (!folders || folders.length === 0) {
        vscode.window.showWarningMessage('No workspace folder is open');
        return;
    }

    const workspaceRoot = folders[0].uri.fsPath;

    // Check if workspace folder actually exists
    const fs = require('fs');
    if (!fs.existsSync(workspaceRoot)) {
        vscode.window.showErrorMessage(`Workspace folder does not exist: ${workspaceRoot}. Please open a valid workspace.`);
        return;
    }
    if (isDiscoveryRunning || isValidationRunning) {
        vscode.window.showWarningMessage('Validation already in progress');
        return;
    }

    isDiscoveryRunning = true;
    sb.update('Scanning...', true);

    try {
        // Phase 1: Discovery - Fast workspace scan with cost estimation (client-side)
        // Use local file discovery that reads content, works with both local and remote APIs
        const discoveryResponse = await vc.discoverFilesLocal(workspaceRoot, 1000);

        if (!discoveryResponse.success) {
            throw new Error(discoveryResponse.error || 'Discovery failed');
        }

        const discovery = discoveryResponse.data;
        isDiscoveryRunning = false;

        if (discovery.fileCount === 0) {
            vscode.window.showInformationMessage('No supported source files found in workspace');
            sb.update('No files', false);
            return;
        }

        // Show cost/confirmation dialog
        const confirmMessage = `Found ${discovery.fileCount} files (${(discovery.totalSizeBytes / 1024).toFixed(1)} KB)\n` +
            `Estimated cost: $${discovery.estimatedCost.toFixed(2)}` +
            (discovery.costBreakdown ? ` (${discovery.costBreakdown.description})` : '') +
            `\nEstimated time: ~${Math.ceil(discovery.estimatedTimeSeconds / 60)} min`;

        const shouldProceed = await vscode.window.showInformationMessage(
            confirmMessage,
            { modal: true },
            'Validate',
            'Cancel'
        );

        if (shouldProceed !== 'Validate') {
            sb.update('Ready', false);
            return;
        }

        // Phase 2: Create stream session with file contents
        isValidationRunning = true;
        sb.update(`Starting validation...`, true);

        // Send files with content to support remote APIs
        const filesWithContent = discovery.files.map((f: any) => ({
            path: f.path,
            relativePath: f.relativePath,
            content: f.content,
            language: f.language
        }));
        const sessionResponse = await vc.createStreamSessionWithFiles(filesWithContent);

        if (!sessionResponse.success) {
            throw new Error(sessionResponse.error || 'Failed to create stream session');
        }

        const { sessionId, streamUrl } = sessionResponse.data;

        // Build full SSE URL (API returns relative path)
        const apiUrl = configManager?.get('apiUrl') as string || 'http://localhost:3000';
        const baseUrl = apiUrl.replace(/\/$/, '');
        const fullStreamUrl = streamUrl.startsWith('http') ? streamUrl : `${baseUrl}${streamUrl}`;

        // Get auth token for SSE connection (EventSource doesn't support headers)
        const token = await authManager?.getAccessToken();
        const authStreamUrl = token ? `${fullStreamUrl}?token=${encodeURIComponent(token)}` : fullStreamUrl;

        console.log('[Stream] Connecting to:', authStreamUrl);

        // Phase 3: Connect to SSE stream and validate
        const aggregatedIssues: any[] = [];
        let validatedCount = 0;
        let totalFiles = discovery.fileCount;

        await vscode.window.withProgress(
            {
                location: vscode.ProgressLocation.Notification,
                title: 'AI Validator: Streaming Validation',
                cancellable: true
            },
            async (progress, token) => {
                return new Promise<void>((resolve, reject) => {
                    // Connect to SSE stream with auth token in URL
                    const eventSource = new EventSource(authStreamUrl);
                    let cancelled = false;

                    token.onCancellationRequested(() => {
                        cancelled = true;
                        eventSource.close();
                        vc.cancelStream(sessionId);
                        resolve();
                    });

                    eventSource.addEventListener('connected', (event: MessageEvent) => {
                        console.log('[Stream] Connected:', event.data);
                    });

                    eventSource.addEventListener('file-start', (event: MessageEvent) => {
                        const data = JSON.parse(event.data);
                        sb.update(`Validating ${data.progress.currentFile}/${data.progress.totalFiles}...`, true);
                        progress.report({ 
                            message: `Validating ${data.relativePath || 'file'}...`,
                            increment: 100 / totalFiles 
                        });
                    });

                    eventSource.addEventListener('file-complete', (event: MessageEvent) => {
                        const data = JSON.parse(event.data);
                        validatedCount++;

                        // Aggregate issues with file path
                        const issues = (data.result?.issues || []).map((i: any) => ({
                            ...i,
                            fileName: data.relativePath
                        }));
                        aggregatedIssues.push(...issues);

                        // Update diagnostics in real-time
                        if (issues.length > 0) {
                            const uri = vscode.Uri.file(data.filePath);
                            dm.setDiagnostics(uri, issues);
                        }

                        // Update sidebar in real-time with accumulated results
                        const partialResult: ValidationResult = {
                            issues: aggregatedIssues as any,
                            rawIssues: [],
                            metadata: {
                                validatorVersion: 'streaming',
                                executionTime: 0,
                                validatorsUsed: ['streaming'],
                                fileName: `Workspace (${validatedCount}/${totalFiles} files)`
                            } as any
                        };
                        sidebarProvider?.update(partialResult, { appendToHistory: false });

                        sb.update(`Validated ${validatedCount}/${totalFiles} (${aggregatedIssues.length} issues)`, true);
                        progress.report({ 
                            message: `Found ${aggregatedIssues.length} issues in ${validatedCount} files`,
                            increment: 0 
                        });
                    });

                    eventSource.addEventListener('file-error', (event: MessageEvent) => {
                        const data = JSON.parse(event.data);
                        console.error('[Stream] File error:', data.error);
                        validatedCount++;
                    });

                    eventSource.addEventListener('stream-complete', (event: MessageEvent) => {
                        eventSource.close();
                        resolve();
                    });

                    eventSource.addEventListener('stream-error', (event: MessageEvent) => {
                        eventSource.close();
                        const data = JSON.parse(event.data);
                        reject(new Error(data.error || 'Stream error'));
                    });

                    eventSource.onerror = (error: Event) => {
                        if (!cancelled) {
                            console.error('[Stream] SSE error:', error);
                            eventSource.close();
                            reject(new Error('Connection lost'));
                        }
                    };
                });
            }
        );

        isValidationRunning = false;

        // Show final results
        const aggregateResult: ValidationResult = {
            issues: aggregatedIssues as any,
            rawIssues: [],
            metadata: {
                validatorVersion: 'streaming',
                executionTime: 0,
                validatorsUsed: ['streaming'],
                fileName: `Workspace (${validatedCount} files)`
            } as any
        };

        lastValidationResult = aggregateResult;
        sidebarProvider?.update(aggregateResult, { appendToHistory: false });

        const count = aggregatedIssues.length;
        const costInfo = discovery.costBreakdown 
            ? `Cost: $${discovery.estimatedCost.toFixed(2)} (${discovery.costBreakdown.description})`
            : `Cost: $${discovery.estimatedCost.toFixed(2)}`;
        
        if (count === 0) {
            statusBar.update('✓ No issues', false);
            vscode.window.showInformationMessage(`Workspace validated (${validatedCount} files, ${costInfo}). No issues found.`);
        } else {
            statusBar.update(`${count} issues found`, false);
            vscode.window.showInformationMessage(`Workspace validated (${validatedCount} files, ${costInfo}). Found ${count} issues.`);
        }

    } catch (error: any) {
        isDiscoveryRunning = false;
        isValidationRunning = false;
        console.error('[AI Validator] validateWorkspace failed:', error);
        vscode.window.showErrorMessage(`Validation failed: ${error.message}`);
        statusBar.update('Error', false);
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

async function refreshAuthStatus() {
    if (!authManager || !statusBar || !configManager) {
        vscode.window.showErrorMessage('Extension not initialized');
        return;
    }
    
    const isAuthenticated = await authManager.isAuthenticated();
    const apiUrl = configManager.get('apiUrl') as string || 'http://localhost:3000';
    
    if (isAuthenticated) {
        const token = await authManager.getAccessToken();
        if (token && validationClient) {
            validationClient.setAuthManager(authManager);
        }
        const user = authManager.getCurrentUser();
        statusBar.showAuthenticated(user?.email || 'Ready');
        vscode.window.showInformationMessage(`Authenticated as ${user?.email || 'user'}`);
    } else {
        // Not authenticated - open browser with IDE redirect
        // Check config for explicit dashboard URL, else derive from apiUrl
        const explicitDashboardUrl = configManager?.get('dashboardUrl') as string;
        const isProduction = apiUrl.includes('render.com') || apiUrl.includes('vercel.app');
        const dashboardUrl = explicitDashboardUrl || (isProduction 
            ? (configManager?.get('productionDashboardUrl') as string || apiUrl.replace(':3000', ':3002'))
            : apiUrl.replace(':3000', ':3002'));
        
        // Use VS Code's uriScheme which gives correct protocol for VS Code/Cursor/Windsurf
        const protocol = vscode.env.uriScheme; // 'vscode', 'cursor', or 'windsurf'
        const redirectUri = encodeURIComponent(`${protocol}://ai-validator.villa-code/login`);
        
        vscode.env.openExternal(vscode.Uri.parse(`${dashboardUrl}/login?ide=${protocol}&redirect=${redirectUri}`));
        vscode.window.showInformationMessage(`Opening browser to login. ${vscode.env.appName} will open automatically after login.`);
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
        }
    } catch (error) {
        console.error('Failed to suppress rule:', error);
        vscode.window.showErrorMessage('Failed to suppress rule');
    }
}

export function deactivate() {
    authManager?.dispose();
    diagnosticsManager?.dispose();
    panel?.dispose();
    statusBar?.dispose();
    validationClient?.disconnectWebSocket();
}
