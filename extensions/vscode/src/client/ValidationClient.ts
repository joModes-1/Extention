import axios, { AxiosInstance, AxiosError } from 'axios';
import { io, Socket } from 'socket.io-client';
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { ValidationRequest, ValidationResult, AsyncValidationResponse, ValidationOptions } from '../types/shared';
import { ConfigurationManager } from '../config/ConfigurationManager';
import { AuthManager } from '../auth/AuthManager';

export class ValidationClient {
    private axios: AxiosInstance;
    private socket?: Socket;
    private config: ConfigurationManager; 
    private apiUrl: string;
    private fallbackUrl?: string;
    private usingFallback: boolean = false;
    private apiKey: string;
    private accessToken?: string;
    private jobCallbacks: Map<string, (result: ValidationResult) => void> = new Map();
    private rateLimitedUntilMs: number = 0;
    private lastRateLimitNoticeMs: number = 0;
    private authManager?: AuthManager;
    private isRefreshing: boolean = false;
    private refreshSubscribers: ((token: string) => void)[] = [];
    private logFilePath: string;

    constructor(config: ConfigurationManager) {
        this.config = config;
        const configuredApiUrl = (config.get('apiUrl') as string | undefined) || '';
        const normalizedApiUrl = configuredApiUrl.trim().replace(/\/+$/, '');
        this.apiUrl = normalizedApiUrl || 'http://localhost:3000';

        const enableLocalFallback = Boolean(config.get<boolean>('enableLocalFallback'));
        this.fallbackUrl = enableLocalFallback ? 'http://localhost:3000' : undefined;

        // Use 'test-api-key' in development if no key is configured
        this.apiKey = config.get('apiKey') as string || 'test-api-key';

        this.axios = axios.create({
            baseURL: `${this.apiUrl}/api/v1`,
            validateStatus: (status) => status < 500
        });

        // Set up log file path (same folder as workspace)
        this.logFilePath = path.join(process.cwd(), 'validation-extension.log');

        // Add response interceptor to handle connection failures and fallback
        this.axios.interceptors.response.use(
            response => response,
            async (error: AxiosError) => {
                // If connection failed and not already using fallback, try localhost
                if (!this.usingFallback && this.fallbackUrl &&
                    (error.code === 'ECONNREFUSED' || 
                     error.code === 'ENOTFOUND' || 
                     error.code === 'ETIMEDOUT' ||
                     (error.response?.status && error.response.status >= 500))) {
                    
                    console.log(`[ValidationClient] Production API unreachable, falling back to ${this.fallbackUrl}`);
                    this.usingFallback = true;
                    this.apiUrl = this.fallbackUrl;
                    
                    // Update axios baseURL to fallback
                    this.axios.defaults.baseURL = `${this.fallbackUrl}/api/v1`;
                    
                    // Retry the original request with fallback
                    if (error.config) {
                        error.config.baseURL = `${this.fallbackUrl}/api/v1`;
                        return this.axios.request(error.config);
                    }
                }

                // Enrich network errors with the attempted URL to make debugging easier
                try {
                    const baseURL = (error.config as any)?.baseURL || this.axios.defaults.baseURL;
                    const url = (error.config as any)?.url;
                    (error as any).message = `${error.message}${baseURL ? ` (baseURL: ${baseURL}${url ? `, url: ${url}` : ''})` : ''}`;
                } catch {}
                return Promise.reject(error);
            }
        );

        // Add request interceptor to set auth headers (with proactive token refresh)
        this.axios.interceptors.request.use(async (config) => {
            console.log('[ValidationClient] Request interceptor - checking auth...');
            // Try to get a valid token (proactively refresh if needed)
            if (this.authManager) {
                console.log('[ValidationClient] AuthManager exists, calling ensureValidToken...');
                const validToken = await this.authManager.ensureValidToken();
                if (validToken) {
                    this.accessToken = validToken;
                    console.log('[ValidationClient] Got valid token');
                } else {
                    console.log('[ValidationClient] No valid token returned');
                }
            } else {
                console.log('[ValidationClient] No authManager set!');
            }
            
            if (this.accessToken) {
                config.headers['Authorization'] = `Bearer ${this.accessToken}`;
                console.log('[ValidationClient] Using Bearer token');
            } else {
                config.headers['X-API-Key'] = this.apiKey;
                console.log('[ValidationClient] Using API key fallback');
            }
            return config;
        });

        // Response interceptor for automatic token refresh on 401
        this.axios.interceptors.response.use(
            response => response,
            async (error: AxiosError) => {
                const originalRequest = error.config as any;
                
                if (error?.response?.status === 401 && this.authManager && !originalRequest?._retry) {
                    if (this.isRefreshing) {
                        // Wait for refresh to complete
                        return new Promise((resolve) => {
                            this.refreshSubscribers.push((token: string) => {
                                if (originalRequest) {
                                    originalRequest.headers['Authorization'] = `Bearer ${token}`;
                                    resolve(this.axios(originalRequest));
                                }
                            });
                        });
                    }
                    
                    originalRequest._retry = true;
                    this.isRefreshing = true;
                    
                    try {
                        const newToken = await this.authManager.refreshAccessToken();
                        if (newToken) {
                            this.accessToken = newToken;
                            originalRequest.headers['Authorization'] = `Bearer ${newToken}`;
                            // Notify subscribers
                            this.refreshSubscribers.forEach(callback => callback(newToken));
                            this.refreshSubscribers = [];
                            return this.axios(originalRequest);
                        } else {
                            // Refresh failed, logout
                            await this.authManager.logout();
                            vscode.window.showErrorMessage('Session expired. Please login again.');
                        }
                    } catch (refreshError) {
                        console.error('Token refresh failed:', refreshError);
                    } finally {
                        this.isRefreshing = false;
                    }
                } else if (error?.response?.status === 401) {
                    vscode.window.showErrorMessage('Authentication failed. Please check your API key.');
                } else if (error?.response?.status === 429) {
                    vscode.window.showWarningMessage('Rate limit exceeded. Please try again later.');
                }
                
                return Promise.reject(error);
            }
        );
    }

    setAuthManager(authManager: AuthManager) {
        this.authManager = authManager;
        // Set initial token from authManager
        authManager.getAccessToken().then(token => {
            if (token) this.accessToken = token;
        });
    }

    clearAuthManager() {
        this.authManager = undefined;
        this.accessToken = undefined;
    }

    setAccessToken(token: string | undefined) {
        this.accessToken = token;
    }

    private throwIfRateLimited(): void {
        const now = Date.now();
        if (now < this.rateLimitedUntilMs) {
            const waitMs = this.rateLimitedUntilMs - now;
            const err: any = new Error(`Rate limited. Try again in ${Math.ceil(waitMs / 1000)}s.`);
            err.status = 429;
            err.retryAfterMs = waitMs;
            throw err;
        }
    }

    private handle429AndThrow(resp: any): never {
        const now = Date.now();

        // Axios normalizes header keys to lowercase
        const retryAfterHeader = resp?.headers?.['retry-after'];
        const retryAfterSeconds = retryAfterHeader != null ? Number(retryAfterHeader) : NaN;

        // Default to 60s when server doesn't provide Retry-After
        const retryAfterMs = Number.isFinite(retryAfterSeconds)
            ? Math.max(0, retryAfterSeconds) * 1000
            : 60_000;

        this.rateLimitedUntilMs = Math.max(this.rateLimitedUntilMs, now + retryAfterMs);

        // Avoid spamming the user with popups
        if (now - this.lastRateLimitNoticeMs > 10_000) {
            this.lastRateLimitNoticeMs = now;
            vscode.window.showWarningMessage(
                `AI Validator rate limit hit. Pausing requests for ${Math.ceil(retryAfterMs / 1000)}s.`
            );
        }

        const err: any = new Error('Rate limit exceeded');
        err.status = 429;
        err.retryAfterMs = retryAfterMs;
        throw err;
    }

    private writeToLog(level: string, message: string, data?: any): void {
        try {
            const timestamp = new Date().toISOString();
            const logEntry = `[${timestamp}] [${level.toUpperCase()}] ${message}`;
            const dataStr = data ? '\n' + JSON.stringify(data, null, 2) : '';
            const fullLine = logEntry + dataStr + '\n';
            fs.appendFileSync(this.logFilePath, fullLine);
        } catch (err) {
            console.error('Failed to write to log file:', err);
        }
    }

    private logValidationRequest(request: ValidationRequest): void {
        const req = request as any;
        this.writeToLog('info', '=== VALIDATION REQUEST ===', {
            fileName: request.fileName,
            language: request.language,
            multiFileMode: req.multiFileMode,
            fileListCount: req.fileList?.length,
            timestamp: new Date().toISOString()
        });
    }

    private logValidationResponse(result: ValidationResult): void {
        this.writeToLog('info', '=== VALIDATION RESPONSE ===', {
            issuesFound: result.issues?.length || 0,
            timestamp: new Date().toISOString()
        });
    }

    async validateSync(request: ValidationRequest): Promise<ValidationResult> {
        this.throwIfRateLimited();
        const maxIssues = this.config.get('maxIssues');

        console.log(`[VillaExtension] validateSync called for: ${request.fileName}`);
        console.log(`[VillaExtension] Content length: ${request.content?.length || 0} chars`);
        console.log(`[VillaExtension] Language: ${request.language}`);

        // Log the validation request
        this.logValidationRequest(request);

        console.log('[VillaExtension] Sending request to API...');
        const resp = await this.axios.post('/validate/sync', {
            ...request,
            preferences: {
                ...request.preferences,
                maxIssues: maxIssues === -1 ? undefined : maxIssues
            }
        });

        console.log(`[VillaExtension] API response status: ${resp.status}`);

        if (resp.status === 429) {
            console.warn('[VillaExtension] Rate limited!');
            return this.handle429AndThrow(resp);
        }

        // If backend returns a structured error payload, surface it as an exception
        const payload = (resp as any)?.data;
        if (payload && payload.success === false) {
            const msg = payload?.error?.message || payload?.data?.message || 'Validation failed';
            console.error(`[VillaExtension] Validation failed: ${msg}`);
            const err: any = new Error(msg);
            err.status = resp.status;
            throw err;
        }

        const result = payload?.data ?? payload;
        console.log(`[VillaExtension] Validation complete: ${result.issues?.length || 0} issues found`);
        
        // Log the response
        this.logValidationResponse(result);

        return result;
    }

    async validateAsync(request: ValidationRequest): Promise<string> {
        this.throwIfRateLimited();
        const maxIssues = this.config.get('maxIssues');

        const resp = await this.axios.post<AsyncValidationResponse>('/validate/async', {
            ...request,
            preferences: {
                ...request.preferences,
                maxIssues: maxIssues === -1 ? undefined : maxIssues
            }
        });

        if ((resp as any).status === 429) {
            return this.handle429AndThrow(resp);
        }

        const payload = (resp as any)?.data;
        if (payload && (payload as any).success === false) {
            const msg = (payload as any)?.error?.message || (payload as any)?.data?.message || 'Async validation failed';
            const err: any = new Error(msg);
            err.status = (resp as any).status;
            throw err;
        }

        return (resp.data as any)?.data?.jobId ?? (resp.data as any)?.jobId;
    }

    async getJobStatus(jobId: string): Promise<ValidationResult | null> {
        const resp = await this.axios.get(`/jobs/${jobId}/status`);
        return resp.data?.data ?? resp.data ?? null;
    }

    async sendFeedback(feedback: any): Promise<void> {
        await this.axios.post('/feedback', feedback);
    }

    // ============================================================================
    // Phase 1-3: Streaming Validation API
    // ============================================================================

    async discoverFiles(workspaceRoot: string): Promise<any> {
        this.throwIfRateLimited();

        console.log('[VillaExtension] Discovering files for workspace:', workspaceRoot);

        const resp = await this.axios.post('/validate/discover', {
            workspaceRoot,
            maxFiles: 1000
        });

        if (resp.status === 429) {
            return this.handle429AndThrow(resp);
        }

        return resp.data;
    }

    // Client-side file discovery for remote API support
    // Scans files locally and returns file list with metadata
    async discoverFilesLocal(workspaceRoot: string, maxFiles: number = 1000): Promise<any> {
        const files: Array<{ path: string; relativePath: string; size: number; language: string; content: string }> = [];
        const largeFiles: Array<{ path: string; relativePath: string; size: number }> = [];
        const entryPoints: string[] = [];
        const languages = new Map<string, number>();

        const SUPPORTED_EXTENSIONS = new Map([
            ['.ts', 'typescript'], ['.tsx', 'typescript'],
            ['.js', 'javascript'], ['.jsx', 'javascript'],
            ['.mjs', 'javascript'], ['.cjs', 'javascript'],
            ['.py', 'python'], ['.java', 'java'],
            ['.go', 'go'], ['.rs', 'rust'],
            ['.cpp', 'cpp'], ['.cc', 'cpp'], ['.cxx', 'cpp'],
            ['.c', 'c'], ['.cs', 'csharp'],
            ['.rb', 'ruby'], ['.php', 'php'],
            ['.swift', 'swift'], ['.kt', 'kotlin'],
            ['.scala', 'scala'], ['.vue', 'vue'],
            ['.svelte', 'svelte']
        ]);

        const EXCLUDE_PATTERNS = [
            'node_modules', 'dist', 'build', 'out', '.git',
            'coverage', '__tests__', 'test', 'tests', 'spec',
            '.vscode', '.idea', '.next', '.nuxt',
            '*.log', '*.lock', '*.min.js', '*.min.css',
            '*.png', '*.jpg', '*.jpeg', '*.gif', '*.svg',
            '*.md', '*.txt', '*.json', '*.yaml', '*.yml'
        ];

        const ENTRY_PATTERNS = [
            /index\.(ts|tsx|js|jsx|mjs)$/i,
            /main\.(ts|tsx|js|jsx|mjs)$/i,
            /app\.(ts|tsx|js|jsx|mjs)$/i,
            /server\.(ts|tsx|js|jsx|mjs)$/i,
            /cli\.(ts|tsx|js|jsx|mjs)$/i
        ];

        const MAX_FILE_SIZE = 1024 * 1024; // 1MB

        function shouldExclude(name: string, relativePath: string): boolean {
            const normalizedPath = relativePath.replace(/\\/g, '/');
            return EXCLUDE_PATTERNS.some(pattern => {
                if (pattern.includes('*')) {
                    const regex = new RegExp(pattern.replace(/\*/g, '.*').replace(/\./g, '\\.'));
                    return regex.test(name) || regex.test(normalizedPath);
                }
                return name === pattern ||
                       normalizedPath.includes(`/${pattern}/`) ||
                       (pattern.startsWith('.') && name.startsWith(pattern));
            });
        }

        function detectLanguage(fileName: string): string | null {
            const ext = path.extname(fileName).toLowerCase();
            return SUPPORTED_EXTENSIONS.get(ext) || null;
        }

        function isEntryPoint(fileName: string, relativePath: string): boolean {
            const normalizedPath = relativePath.replace(/\\/g, '/');
            return ENTRY_PATTERNS.some(pattern => pattern.test(normalizedPath));
        }

        async function scanDirectory(currentDir: string, relativeDir: string): Promise<void> {
            if (files.length >= maxFiles) return;

            const fullDirPath = path.join(currentDir, relativeDir);
            const entries = await fs.promises.readdir(fullDirPath, { withFileTypes: true });

            for (const entry of entries) {
                if (files.length >= maxFiles) break;

                const relativePath = relativeDir
                    ? path.join(relativeDir, entry.name)
                    : entry.name;

                if (shouldExclude(entry.name, relativePath)) continue;

                if (entry.isDirectory()) {
                    await scanDirectory(currentDir, relativePath);
                } else if (entry.isFile()) {
                    const fullPath = path.join(currentDir, relativePath);
                    const stats = await fs.promises.stat(fullPath);

                    if (stats.size > MAX_FILE_SIZE) {
                        largeFiles.push({
                            path: fullPath,
                            relativePath,
                            size: stats.size
                        });
                        continue;
                    }

                    const language = detectLanguage(entry.name);
                    if (!language) continue;

                    try {
                        const content = await fs.promises.readFile(fullPath, 'utf-8');
                        files.push({
                            path: fullPath,
                            relativePath,
                            size: stats.size,
                            language,
                            content
                        });

                        languages.set(language, (languages.get(language) || 0) + 1);

                        if (isEntryPoint(entry.name, relativePath)) {
                            entryPoints.push(relativePath);
                        }
                    } catch (err) {
                        console.warn(`[VillaExtension] Failed to read file: ${fullPath}`, err);
                    }
                }
            }
        }

        try {
            await scanDirectory(workspaceRoot, '');
        } catch (err) {
            console.error('[VillaExtension] Failed to scan workspace:', err);
            throw new Error(`Failed to scan workspace: ${err}`);
        }

        // Calculate estimates
        const totalLines = files.reduce((sum, f) => sum + f.content.split(/\r?\n/).length, 0);
        const totalSizeBytes = files.reduce((sum, f) => sum + f.size, 0);
        const estimatedCost = Math.round((totalLines * 0.003 + files.length * 0.5) * 100) / 100;
        const estimatedTimeSeconds = Math.round(files.length * 2.5);

        return {
            success: true,
            data: {
                fileCount: files.length,
                totalLines,
                totalSizeBytes,
                estimatedCost,
                estimatedTimeSeconds,
                files,
                largeFiles,
                entryPoints,
                languages: Object.fromEntries(languages),
                costBreakdown: {
                    model: 'default',
                    inputTokens: Math.round(totalLines * 4.5),
                    outputTokens: files.length * 500,
                    inputCost: Math.round(totalLines * 0.003 * 1000) / 1000,
                    outputCost: Math.round(files.length * 0.5 * 1000) / 1000,
                    description: 'Default (Sonnet-level)'
                }
            }
        };
    }

    async createStreamSession(workspaceRoot: string, filePaths: string[]): Promise<any> {
        this.throwIfRateLimited();

        console.log('[VillaExtension] Creating stream session for', filePaths.length, 'files');

        const resp = await this.axios.post('/validate/stream-session', {
            workspaceRoot,
            filePaths,
            userPlan: 'pro',
            options: {
                maxConcurrency: 3,
                batchSize: 5,
                enablePrioritization: true,
                cacheValidations: true,
                stopOnError: false
            }
        });

        if (resp.status === 429) {
            return this.handle429AndThrow(resp);
        }

        return resp.data;
    }

    // Create stream session with file contents (for remote API support)
    async createStreamSessionWithFiles(files: Array<{ path: string; relativePath: string; content: string; language: string }>): Promise<any> {
        this.throwIfRateLimited();

        console.log('[VillaExtension] Creating stream session with', files.length, 'files (with content)');

        try {
            const resp = await this.axios.post('/validate/stream-session-files', {
                files,
                userPlan: 'pro',
                options: {
                    maxConcurrency: 10,
                    batchSize: 5,
                    enablePrioritization: true,
                    cacheValidations: true,
                    stopOnError: false
                }
            });

            if (resp.status === 429) {
                return this.handle429AndThrow(resp);
            }

            // Log response for debugging
            console.log('[VillaExtension] Stream session response:', {
                status: resp.status,
                success: resp.data?.success,
                hasData: !!resp.data?.data,
                error: resp.data?.error
            });

            // Handle non-2xx responses
            if (resp.status >= 400) {
                const errorMsg = resp.data?.error?.message || resp.data?.message || `HTTP ${resp.status}`;
                console.error('[VillaExtension] Stream session failed:', errorMsg);
                return { success: false, error: errorMsg };
            }

            return resp.data;
        } catch (error: any) {
            console.error('[VillaExtension] Stream session error:', error?.message);
            // Return structured error so caller can check success field
            return { 
                success: false, 
                error: error?.response?.data?.error?.message || error?.response?.data?.message || error?.message || 'Request failed' 
            };
        }
    }

    async cancelStream(sessionId: string): Promise<void> {
        try {
            await this.axios.delete(`/validate/stream/${sessionId}`);
        } catch (error) {
            console.error('[VillaExtension] Failed to cancel stream:', error);
        }
    }

    connectWebSocket(): void {
        // Non-blocking WebSocket connection
        setImmediate(() => {
            try {
                const wsTimeoutMsRaw = this.config.get<number>('wsTimeoutMs');
                const wsTimeoutMs = Number.isFinite(wsTimeoutMsRaw) ? Math.max(0, wsTimeoutMsRaw) : 20_000;
                this.socket = io(this.apiUrl, {
                    transports: ['websocket'],
                    extraHeaders: { 'X-API-Key': this.apiKey },
                    reconnection: true,
                    reconnectionAttempts: 3,
                    reconnectionDelay: 1000,
                    timeout: wsTimeoutMs,
                    autoConnect: true
                });

                this.socket.on('connect', () => {
                    console.log('[AI Validator] WebSocket connected');
                });

                this.socket.on('disconnect', () => {
                    console.log('[AI Validator] WebSocket disconnected');
                });

                this.socket.on('connect_error', (err) => {
                    console.warn('[AI Validator] WebSocket error', err?.message);
                });

                this.socket.on('validation.result', (payload: { jobId: string; result: ValidationResult }) => {
                    const cb = this.jobCallbacks.get(payload.jobId);
                    if (cb) {
                        cb(payload.result);
                        this.jobCallbacks.delete(payload.jobId);
                    }
                });
            } catch (e) {
                console.warn('[AI Validator] Failed to connect WebSocket', (e as Error).message);
            }
        });
    }

    disconnectWebSocket(): void {
        try {
            this.socket?.close();
            this.socket = undefined;
        } catch {}
    }
}
