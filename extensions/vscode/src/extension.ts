import * as vscode from 'vscode';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { DiagnosticsManager } from './diagnostics/DiagnosticsManager';
import { StatusBarManager } from './ui/StatusBarManager';
import { ValidationPanel } from './panel/ValidationPanel';
import { ConfigurationManager } from './config/ConfigurationManager';
import { ValidationClient } from './client/ValidationClient';
import { AuthManager } from './auth/AuthManager';
import { Issue, ValidationResult } from './types/shared';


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
let lastValidatedHash: Map<string, string> = new Map();
let validationInProgress = false;
let queuedValidation: (() => Promise<void>) | null = null;
let authManager: AuthManager | undefined;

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

async function validateProject() {
    if (!validationClient || !statusBar) {
        vscode.window.showErrorMessage('Extension not fully initialized yet');
        return;
    }

    const vc = validationClient;
    const sb = statusBar;

    sb.update('Validating project...', true);

    try {
        const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
        if (!workspaceFolder) {
            vscode.window.showErrorMessage('No workspace folder open');
            sb.update('Error', false);
            return;
        }

        const include = '**/*.{ts,tsx,js,jsx,mjs,cjs,py,rb,go,java,kt,kts,scala,rs,swift,cs,cpp,c,cc,cxx,h,hpp,hh,hxx,php,sh,bash,zsh,ps1,lua,pl,pm,r,sql,graphql,gql,proto,yaml,yml,toml,ini,md,json,xml,html,css,scss,less}';
        const exclude = '{**/node_modules/**,**/.git/**,**/.next/**,**/.turbo/**,**/dist/**,**/build/**,**/out/**,**/coverage/**,**/logs/**,**/*.map,**/*.log,**/*.min.js,**/*.lock,**/package-lock.json,**/pnpm-lock.yaml,**/yarn.lock}';
        const uris = await vscode.workspace.findFiles(include, exclude);

        const relPaths = uris
            .filter(u => u.scheme === 'file')
            .map(u => vscode.workspace.asRelativePath(u, false).replace(/\\/g, '/'))
            .filter(p => p && !p.includes('..'));

        if (relPaths.length === 0) {
            vscode.window.showInformationMessage('No source files found to validate');
            sb.update('Ready', false);
            return;
        }

        const preferences = {
            maxIssues: configManager?.get('maxIssues') as number || 100,
            privacyMode: configManager?.get('privacyMode') as string || 'local-first',
            skipArchitectural: true
        };

        const chunkSize = 200;
        const aggregatedFiles: any[] = [];
        let canceled = false;

        await vscode.window.withProgress(
            {
                location: vscode.ProgressLocation.Notification,
                cancellable: true,
                title: 'AI Validator: Validating project'
            },
            async (progress, token) => {
                const total = relPaths.length;
                let validatedSoFar = 0;

                progress.report({ message: `0/${total} files`, increment: 0 });

                token.onCancellationRequested(() => {
                    canceled = true;
                    sb.update('Canceling... (finishing current chunk)', true);
                });

                for (let i = 0; i < relPaths.length; i += chunkSize) {
                    if (canceled) break;
                    const chunk = relPaths.slice(i, i + chunkSize);
                    const nextCount = Math.min(i + chunk.length, total);
                    sb.update(`Validating project... (${nextCount}/${total})`, true);
                    progress.report({
                        message: `${validatedSoFar}/${total} files`,
                        increment: 0
                    });

                    const result = await vc.validateScopedSync({
                        scope: {
                            mode: 'files',
                            files: chunk,
                            includeRelated: false,
                            maxFiles: chunk.length
                        },
                        workspaceRoot: workspaceFolder.uri.fsPath,
                        preferences
                    });

                    const payload = result as any;
                    const data = payload?.data ?? payload;
                    const files = Array.isArray(data?.files) ? data.files : [];
                    aggregatedFiles.push(...files);

                    validatedSoFar = nextCount;
                    const pct = (chunk.length / total) * 100;
                    progress.report({ message: `${validatedSoFar}/${total} files`, increment: pct });
                }
            }
        );

        const allIssuesRaw = aggregatedFiles.flatMap((f: any) => (f?.issues || []).map((i: any) => {
            const rawName = String(f?.fileName ?? f?.path ?? '').trim();
            const absName = rawName && path.isAbsolute(rawName)
                ? rawName
                : path.join(workspaceFolder.uri.fsPath, rawName);
            const rel = rawName
                ? path.relative(workspaceFolder.uri.fsPath, absName)
                : '';
            const display = rel
                ? rel.split(path.sep).join('/')
                : rawName;

            return {
                ...i,
                fileName: display,
                metadata: { ...(i?.metadata || {}), fileName: display }
            };
        }));

        const allIssues = allIssuesRaw.filter((issue: any) => {
            const severity = String(issue?.severity ?? '').toLowerCase();
            const source = String(issue?.source ?? issue?.validator ?? '').toLowerCase();
            const message = String(issue?.message ?? '').toLowerCase();
            if (severity === 'info' && source.includes('tree-sitter')) return false;
            if (severity === 'info' && message.includes('root node type')) return false;
            if (source.includes('eslint') && message.includes('could not find config file')) return false;
            if (source.includes('eslint') && message.includes('no eslint configuration')) return false;
            return true;
        });

        if (!panel) {
            panel = new ValidationPanel(extensionUriForPanel ?? vscode.Uri.file(process.cwd()));
        }

        const workspaceRoot = workspaceFolder.uri.fsPath;
        if (workspaceRoot && (allIssues as any)?.length) {
            (allIssues as any).forEach((issue: any) => {
                const fileAbs = issue.fileName && path.isAbsolute(issue.fileName) ? issue.fileName : (issue.fileName ? path.join(workspaceRoot, issue.fileName) : '');
                const rel = fileAbs ? path.relative(workspaceRoot, fileAbs) : '';
                const display = rel ? rel.split(path.sep).join('/') : issue.fileName;
                issue.fileName = display;
            });
        }

        panel.update({
            issues: allIssues,
            summary: undefined,
            stats: undefined,
            metadata: {
                scoped: true,
                project: true,
                fileCount: aggregatedFiles.length
            }
        } as any);
        panel.show();

        if (canceled) {
            sb.update(`Project: canceled (${aggregatedFiles.length} files)`, false);
            vscode.window.showWarningMessage(`Project validation canceled: ${aggregatedFiles.length} files, ${allIssues.length} issues so far.`);
        } else {
            sb.update(`Project: ${allIssues.length} issues`, false);
            vscode.window.showInformationMessage(`Project validation complete: ${aggregatedFiles.length} files, ${allIssues.length} issues.`);
        }
    } catch (error) {
        console.error('[AI Validator] Project validation error:', error);
        sb.update('Error', false);
        const message = (error as any)?.message ? String((error as any).message) : 'Unknown error';
        vscode.window.showErrorMessage(`Project validation failed: ${message}`);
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
        const apiUrl = configManager.get('apiUrl') as string || 'http://localhost:3000';
        
        // Initialize AuthManager and check authentication
        authManager = new AuthManager(context, apiUrl);
        const isAuthenticated = await authManager.isAuthenticated();
        
        validationClient = new ValidationClient(configManager);
        
        // If authenticated, set up auth manager for validation client
        if (isAuthenticated) {
            validationClient.setAuthManager(authManager);
        }
        
        diagnosticsManager = new DiagnosticsManager();
        statusBar = new StatusBarManager();
        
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
        }, 2000);

        context.subscriptions.push(
            vscode.workspace.onDidSaveTextDocument(async (document: vscode.TextDocument) => {
                const autoValidate = Boolean(configManager?.get('autoValidate'));
                if (!autoValidate) return;
                if (document.uri.scheme !== 'file') return;
                await ensureInitialized(context);
                await validateFile(document);
            })
        );
        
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

export function activate(context: vscode.ExtensionContext) {
    console.log('AI Validator extension activating (fast mode)');

    extensionUriForPanel = context.extensionUri;
    
    // Register URI handler for OAuth callback
    context.subscriptions.push(
        vscode.window.registerUriHandler({
            handleUri(uri: vscode.Uri) {
                console.log('[AI Validator] Received URI:', uri.toString());
                
                if (uri.authority === 'ai-validator.ai-validator-vscode' && uri.path === '/login') {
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
        vscode.commands.registerCommand('aiValidator.validateFile', async () => {
            await ensureInitialized(context);
            return validateFile();
        }),
        vscode.commands.registerCommand('aiValidator.validateProject', async () => {
            await ensureInitialized(context);
            return validateProject();
        }),
        vscode.commands.registerCommand('aiValidator.openPanel', async () => {
            await ensureInitialized(context);
            if (!panel) {
                panel = new ValidationPanel(context.extensionUri);
            }
            panel.show();
        }),
        vscode.commands.registerCommand('aiValidator.debugPanel', async () => {
            await ensureInitialized(context);
            if (!panel) {
                panel = new ValidationPanel(context.extensionUri);
            }
            panel.show();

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
            panel.update(fakeResult);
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
        vscode.commands.registerCommand('aiValidator.refreshAuth', async () => {
            await ensureInitialized(context);
            return refreshAuthStatus();
        })
    ];
    
    commands.forEach(cmd => context.subscriptions.push(cmd));
    
    // Quick activation complete
    console.log('AI Validator extension activated (commands registered)');
    
    // No fix/auto-fix providers are registered (read-only validation mode)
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
            
            const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath;
            if (workspaceRoot && (result as any)?.issues && Array.isArray((result as any).issues)) {
                const fileAbs = fileName && path.isAbsolute(fileName) ? fileName : (fileName ? path.join(workspaceRoot, fileName) : '');
                const rel = fileAbs ? path.relative(workspaceRoot, fileAbs) : '';
                const display = rel ? rel.split(path.sep).join('/') : fileName;

                const filterNoise = (issue: any) => {
                    const severity = String(issue?.severity ?? '').toLowerCase();
                    const source = String(issue?.source ?? issue?.validator ?? '').toLowerCase();
                    const message = String(issue?.message ?? '').toLowerCase();
                    if (severity === 'info' && source.includes('tree-sitter')) return false;
                    if (severity === 'info' && message.includes('root node type')) return false;
                    return true;
                };

                (result as any).metadata = { ...((result as any).metadata || {}), fileName: display };
                (result as any).issues = (result as any).issues
                    .filter(filterNoise)
                    .map((issue: any) => ({
                        ...issue,
                        fileName: String(issue?.fileName ?? display)
                    }));
                if (Array.isArray((result as any).rawIssues)) {
                    (result as any).rawIssues = (result as any).rawIssues
                        .filter(filterNoise)
                        .map((issue: any) => ({
                            ...issue,
                            fileName: String(issue?.fileName ?? display)
                        }));
                }
            }

            diagnosticsManager.setDiagnostics(document.uri, (result as any).issues || []);

            if (!panel) {
                panel = new ValidationPanel(extensionUriForPanel ?? vscode.Uri.file(process.cwd()));
            }
            panel.update(result as any);
            panel.show();
            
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
            const fixableCount = result.issues.filter((i: {suggestedFix?: unknown}) => i.suggestedFix).length;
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
        const dashboardUrl = apiUrl.replace(':3000', ':3002');
        
        // Use VS Code's uriScheme which gives correct protocol for VS Code/Cursor/Windsurf
        const protocol = vscode.env.uriScheme; // 'vscode', 'cursor', or 'windsurf'
        const redirectUri = encodeURIComponent(`${protocol}://ai-validator.ai-validator-vscode/login`);
        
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
