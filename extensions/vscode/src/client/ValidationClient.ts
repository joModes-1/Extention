import axios, { AxiosInstance, AxiosError } from 'axios';

import { io, Socket } from 'socket.io-client';

import * as vscode from 'vscode';

import * as fs from 'fs';

import * as path from 'path';

import { ValidationRequest, ValidationResult, AsyncValidationResponse, ValidationOptions, WebSocketEvent } from '../types/shared';

import { ConfigurationManager } from '../config/ConfigurationManager';

import { AuthManager } from '../auth/AuthManager';



export class ValidationClient {

    private axios: AxiosInstance;

    private socket?: Socket;

    private config: ConfigurationManager; 

    private apiUrl: string;

    private primaryApiUrl: string; // Store original primary URL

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

    private healthCheckTimer?: NodeJS.Timeout;



    private cachedAiModelForEstimation?: { value: string; ts: number };



    // FIX: Add dispose method for proper cleanup

    dispose(): void {

        // Clear health check timer

        if (this.healthCheckTimer) {

            clearInterval(this.healthCheckTimer);

            this.healthCheckTimer = undefined;

        }

        

        // Close WebSocket connection

        if (this.socket) {

            try {

                this.socket.close();

            } catch {

                // ignore

            }

            this.socket = undefined;

        }

        

        // Clear job callbacks to prevent memory leaks

        this.jobCallbacks.clear();

        

        // Clear refresh subscribers

        this.refreshSubscribers = [];

        

        // Clear auth manager reference

        this.authManager = undefined;

    }



    constructor(config: ConfigurationManager) {

        this.config = config;

        const configuredApiUrl = (config.get('apiUrl') as string | undefined) || '';

        const normalizedApiUrl = configuredApiUrl.trim().replace(/\/+$/, '');

        // Hard fallback to https://extention-4ky7.onrender.com — process.env.API_URL is undefined in the
        // bundled extension (no DefinePlugin), so without this any empty/missing config
        // would cause requests to be sent to "undefined/api/v1/..." and hang.
        this.apiUrl = normalizedApiUrl || 'https://extention-4ky7.onrender.com';
        this.primaryApiUrl = this.apiUrl; // Store primary URL for recovery

        const enableLocalFallback = Boolean(config.get<boolean>('enableLocalFallback'));

        this.fallbackUrl = enableLocalFallback ? 'https://extention-4ky7.onrender.com' : undefined;



        // Validate API key - optional for local development

        const apiKeyValue = config.get('apiKey');

        const isLocalDevelopment = this.apiUrl.includes('localhost') || this.apiUrl.includes('127.0.0.1');



        this.apiKey = (typeof apiKeyValue === 'string' ? apiKeyValue : '') || '';



        console.log(`[ValidationClient] Configured baseURL: ${this.apiUrl}/api/v1`);

        this.axios = axios.create({

            baseURL: `${this.apiUrl}/api/v1`,

            validateStatus: (status) => status < 500,

            // No timeout — wait indefinitely for validation to complete.
            // AI validators (Claude, etc.) can take 30-120s.
            timeout: 0

        });



        // Set up log file path (same folder as workspace)

        this.logFilePath = path.join(process.cwd(), 'validation-extension.log');



        // Add response interceptor to handle connection failures and fallback

        this.axios.interceptors.response.use(

            response => response,

            async (error: AxiosError) => {

                // Track retry count to prevent infinite loops

                const retryCount = (error.config as any)?._retryCount || 0;

                if (retryCount >= 2) {

                    console.error('[ValidationClient] Max retries exceeded, giving up');

                    return Promise.reject(error);

                }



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

                    

                    // Start periodic health check to revert to primary when it recovers

                    this.startPrimaryHealthCheck();

                    

                    // Retry the original request with fallback

                    if (error.config) {

                        error.config.baseURL = `${this.fallbackUrl}/api/v1`;

                        (error.config as any)._retryCount = retryCount + 1;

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



        // Add request interceptor to attach auth headers synchronously.
        // No network calls here — expired tokens are handled by the 401 response interceptor below.

        this.axios.interceptors.request.use((config) => {

            if (this.accessToken) {

                config.headers['Authorization'] = `Bearer ${this.accessToken}`;

            } else {

                config.headers['X-API-Key'] = this.apiKey;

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

                        // Wait for refresh to complete with timeout and cleanup

                        return new Promise((resolve, reject) => {

                            const timeoutId = setTimeout(() => {

                                // Remove subscriber on timeout

                                const index = this.refreshSubscribers.indexOf(subscriber);

                                if (index > -1) {

                                    this.refreshSubscribers.splice(index, 1);

                                }

                                reject(new Error('Token refresh timeout'));

                            }, 30000); // 30 second timeout



                            const subscriber = (token: string) => {

                                clearTimeout(timeoutId);

                                if (originalRequest) {

                                    originalRequest.headers['Authorization'] = `Bearer ${token}`;

                                    resolve(this.axios(originalRequest));

                                }

                            };

                            this.refreshSubscribers.push(subscriber);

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

                        // Clear subscribers on error to prevent hanging

                        this.refreshSubscribers = [];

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



    getAccessToken(): string | undefined {

        return this.accessToken;

    }

    async getAccessTokenAsync(): Promise<string | undefined> {

        if (this.accessToken) return this.accessToken;

        if (this.authManager) {
            const token = await this.authManager.getAccessToken();
            if (token) this.accessToken = token;
            return token;
        }

        return undefined;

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



    /**

     * Start periodic health check to detect when primary API recovers

     * and automatically revert from fallback

     */

    private startPrimaryHealthCheck(): void {

        // Clear any existing timer

        if (this.healthCheckTimer) {

            clearInterval(this.healthCheckTimer);

        }



        // Check every 30 seconds

        this.healthCheckTimer = setInterval(async () => {

            if (!this.usingFallback || !this.fallbackUrl) {

                // No longer in fallback mode, stop checking

                if (this.healthCheckTimer) {

                    clearInterval(this.healthCheckTimer);

                    this.healthCheckTimer = undefined;

                }

                return;

            }



            try {

                // Try a lightweight health check on primary API

                const healthUrl = `${this.primaryApiUrl}/health`;

                const response = await axios.get(healthUrl, { timeout: 5000 });

                

                if (response.status === 200) {

                    console.log('[ValidationClient] Primary API recovered, reverting from fallback');

                    

                    // Revert to primary

                    this.usingFallback = false;

                    this.apiUrl = this.primaryApiUrl;

                    this.axios.defaults.baseURL = `${this.primaryApiUrl}/api/v1`;

                    

                    // Stop health check

                    if (this.healthCheckTimer) {

                        clearInterval(this.healthCheckTimer);

                        this.healthCheckTimer = undefined;

                    }

                    

                    vscode.window.showInformationMessage('AI Validator: Connection to primary server restored');

                }

            } catch (error) {

                // Primary still down, continue using fallback

                console.log('[ValidationClient] Primary API still unavailable, staying on fallback');

            }

        }, 30000); // Check every 30 seconds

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



    async validateMultiFile(files: Array<{ content: string; fileName: string; language: string }>): Promise<ValidationResult> {
        this.throwIfRateLimited();
        const maxIssues = this.config.get('maxIssues');

        console.log(`[ValidationClient] validateMultiFile (Async) called for ${files.length} files`);

        const startedAt = Date.now();
        let resp;
        try {
            // Use /async with multi-file payload
            resp = await this.axios.post('/validate/async', {
                multiFileMode: true,
                content: "BATCH_MODE", // Bypass Zod 'content' requirement
                fileList: files.map(f => ({
                    path: f.fileName,
                    name: path.basename(f.fileName),
                    content: f.content,
                    language: f.language
                })),
                preferences: {
                    maxIssues: maxIssues === -1 ? undefined : maxIssues
                }
            });
        } catch (postErr: any) {
            // Fallback to sync if needed
            if (postErr?.response?.status === 404) {
                console.log('[ValidationClient] /async not found for multi-file, falling back to /sync');
                resp = await this.axios.post('/validate/sync', { multiFileMode: true, fileList: files });
            } else {
                throw postErr;
            }
        }

        if (resp.status === 429) return this.handle429AndThrow(resp);

        // Wait for the job result via the Hook (Point 2)
        if (resp.data?.data?.jobId) {
            const jobId = resp.data.data.jobId;
            console.log(`[ValidationClient] Multi-file Job enqueued: ${jobId}. Waiting for Hook...`);
            return this.waitForJobResult(jobId, 120000); // 2 min timeout for large batches
        }

        const payload = (resp as any)?.data;
        if (payload && payload.success === false) {
            throw new Error(payload?.error?.message || 'Multi-file validation failed');
        }

        const result = payload?.data ?? payload;
        console.log(`[ValidationClient] Multi-file validation complete: ${result.issues?.length || 0} issues found`);
        return result;
    }

    /**
     * Wait for a job result using WebSocket "Hooks" or Polling Fallback.
     */
    private async waitForJobResult(jobId: string, timeoutMs: number = 60000): Promise<ValidationResult> {
        return new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
                cleanup();
                reject(new Error(`Validation timed out after ${timeoutMs}ms (Job: ${jobId})`));
            }, timeoutMs);

            const cleanup = () => {
                clearTimeout(timeout);
                this.socket?.off(WebSocketEvent.VALIDATION_RESULT, handleResult);
                this.socket?.off('validation.failed', handleFailure);
                clearInterval(pollingInterval);
            };

            const handleResult = (data: any) => {
                if (data.jobId === jobId) {
                    console.log(`[ValidationClient] Received result via Hook for ${jobId}`);
                    cleanup();
                    resolve(data.result);
                }
            };

            const handleFailure = (data: any) => {
                if (data.jobId === jobId) {
                    console.error(`[ValidationClient] Job ${jobId} failed:`, data.error);
                    cleanup();
                    reject(new Error(data.error || 'Job execution failed'));
                }
            };

            // 1. Setup WebSocket Hook (Primary)
            if (this.socket && this.socket.connected) {
                this.socket.emit('subscribe:validation', jobId);
                this.socket.on(WebSocketEvent.VALIDATION_RESULT, handleResult);
                this.socket.on('validation.failed', handleFailure);
            }

            // 2. Setup Polling Fallback (Secondary)
            const pollingInterval = setInterval(async () => {
                try {
                    const resp = await this.axios.get(`/validate/result/${jobId}`);
                    const { status, result } = resp.data?.data || {};
                    
                    if (status === 'completed' && result) {
                        console.log(`[ValidationClient] Received result via Polling for ${jobId}`);
                        cleanup();
                        resolve(result);
                    } else if (status === 'failed') {
                        cleanup();
                        reject(new Error('Job failed during polling'));
                    }
                } catch (err) {
                    // Ignore polling errors and continue until timeout
                }
            }, 3000); // Poll every 3 seconds
        });
    }

    async validateSync(request: ValidationRequest): Promise<ValidationResult> {
        this.throwIfRateLimited();
        const maxIssues = this.config.get('maxIssues');

        // BYPASS BACKEND IF LOCAL KEY IS PRESENT (CLINE-STYLE)
        const localApiKey = this.config.get<string>('apiKey');
        const localProvider = this.config.get<string>('provider');
        const localModel = this.config.get<string>('model');

        if (localApiKey && localApiKey.trim().length > 10 && localProvider) {
            console.log(`[ValidationClient] BYOK Detected (${localProvider}). Performing local validation...`);
            try {
                const { LocalAIClient } = require('./LocalAIClient');
                const localClient = new LocalAIClient(localProvider, localApiKey, localModel);
                const result = await localClient.validateLocally({
                    ...request,
                    preferences: {
                        ...request.preferences,
                        maxIssues: maxIssues === -1 ? undefined : maxIssues
                    }
                });
                console.log(`[ValidationClient] Local validation complete: ${result.issues?.length || 0} issues found`);
                return result;
            } catch (localErr: any) {
                console.error(`[ValidationClient] Local validation failed, falling back to backend: ${localErr.message}`);
                // Fall through to standard backend validation if local fails
            }
        }

        console.log(`[VillaExtension] validateSync called for: ${request.fileName}`);

        console.log(`[VillaExtension] Content length: ${request.content?.length || 0} chars`);

        console.log(`[VillaExtension] Language: ${request.language}`);



        // Log the validation request

        this.logValidationRequest(request);



        // INDUSTRIAL SCALE: Use /async route to free up server connections
        const startedAt = Date.now();
        let resp;
        try {
            resp = await this.axios.post('/validate/async', {
                ...request,
                preferences: {
                    ...request.preferences,
                    maxIssues: maxIssues === -1 ? undefined : maxIssues
                }
            });
        } catch (postErr: any) {
            // Fallback to sync if async is not available on this server version
            if (postErr?.response?.status === 404) {
                console.log('[ValidationClient] /async not found, falling back to /sync');
                resp = await this.axios.post('/validate/sync', request);
            } else {
                console.error(`[ValidationClient] Async request failed: ${postErr?.message}`);
                throw postErr;
            }
        }

        if (resp.status === 429) return this.handle429AndThrow(resp);

        // If we got a jobId, wait for the result via Hook or Polling
        if (resp.data?.data?.jobId) {
            const jobId = resp.data.data.jobId;
            console.log(`[ValidationClient] Job enqueued: ${jobId}. Waiting for Hook...`);
            return this.waitForJobResult(jobId);
        }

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

    async discoverFilesLocal(workspaceRoot: string, maxFiles: number = 1000, aiModel?: string): Promise<any> {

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

            'node_modules',

            'bower_components',

            'jspm_packages',

            '.pnpm-store',

            'vendor',

            'dist',

            'build',

            'out',

            '.output',

            '.nuxt',

            '.next',

            '.vercel',

            '.serverless',

            'target',

            'bin',

            'obj',

            'coverage',

            '.nyc_output',

            '__pycache__',

            '.pytest_cache',

            '.tox',

            '__tests__',

            '__mocks__',

            '__fixtures__',

            'cypress',

            'playwright-report',

            'test-results',

            'tests',

            'test',

            'spec',

            '*.spec.*',

            '*.test.*',

            'e2e',

            '.git',

            '.vscode',

            '.idea',

            '.cache',

            '.turbo',

            '*.log',

            '*.lock',

            '*.min.js',

            '*.min.css',

            '*.md',

            '*.markdown',

            '*.txt',

            '*.json',

            '*.yaml',

            '*.yml',

            '.env*',

            '*.png',

            '*.jpg',

            '*.jpeg',

            '*.gif',

            '*.svg',

            '*.ico',

            '*.webp',

            '*.pdf'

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



        const MODEL_PRICING: Record<string, { input: number; output: number; description: string }> = {

            'claude-3-opus': { input: 0.015, output: 0.075, description: 'Claude 3 Opus' },

            'claude-3-sonnet': { input: 0.003, output: 0.015, description: 'Claude 3 Sonnet' },

            'claude-3-haiku': { input: 0.00025, output: 0.00125, description: 'Claude 3 Haiku' },

            'gpt-4': { input: 0.03, output: 0.06, description: 'GPT-4' },

            'gpt-4-turbo': { input: 0.01, output: 0.03, description: 'GPT-4 Turbo' },

            'gpt-3.5-turbo': { input: 0.0005, output: 0.0015, description: 'GPT-3.5 Turbo' },

            'groq-llama-3-70b': { input: 0.0007, output: 0.0009, description: 'Groq Llama 3 70B' },

            'groq-llama-3-8b': { input: 0.0002, output: 0.0002, description: 'Groq Llama 3 8B' },

            'default': { input: 0.003, output: 0.012, description: 'Default (Sonnet-level)' }

        };

        const TOKENS_PER_LINE = 4.5;



        const totalLines = files.reduce((sum, f) => sum + f.content.split(/\r?\n/).length, 0);

        const totalSizeBytes = files.reduce((sum, f) => sum + f.size, 0);



        const normalizedModel = this.normalizeAiModel(aiModel);

        const pricing = MODEL_PRICING[normalizedModel] || MODEL_PRICING.default;

        const estimatedInputTokens = totalLines * TOKENS_PER_LINE;

        const estimatedOutputTokens = files.length * 500;

        const inputCost = (estimatedInputTokens / 1000) * pricing.input;

        const outputCost = (estimatedOutputTokens / 1000) * pricing.output;

        const estimatedCost = Math.round((inputCost + outputCost) * 100) / 100;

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

                    model: normalizedModel,

                    inputTokens: Math.round(totalLines * 4.5),

                    outputTokens: files.length * 500,

                    inputCost: Math.round(inputCost * 1000) / 1000,

                    outputCost: Math.round(outputCost * 1000) / 1000,

                    description: pricing.description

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



    async connectWebSocket(): Promise<void> {
        // Fetch token before connecting
        const token = await this.getAccessTokenAsync();
        
        // Non-blocking WebSocket connection
        setImmediate(() => {
            try {
                const wsTimeoutMsRaw = this.config.get<number>('wsTimeoutMs');
                const wsTimeoutMs = Number.isFinite(wsTimeoutMsRaw) ? Math.max(0, wsTimeoutMsRaw) : 20_000;
                this.socket = io(this.apiUrl, {
                    transports: ['websocket'],
                    auth: { token: token },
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



    private normalizeAiModel(model: string | undefined): string {

        const m = (model || '').toLowerCase();

        if (!m) return 'default';

        

        // Claude models (including newer 3.5 variants)

        if (m.includes('claude-3') && m.includes('opus')) return 'claude-3-opus';

        if ((m.includes('claude-3') || m.includes('claude3')) && m.includes('sonnet')) return 'claude-3-sonnet';

        if ((m.includes('claude-3') || m.includes('claude3')) && m.includes('haiku')) return 'claude-3-haiku';

        

        // GPT-4 models (including 4o, 4-turbo, 4o-mini)

        if (m.includes('gpt-4o-mini') || m.includes('4o-mini')) return 'gpt-4-turbo'; // Similar pricing

        if (m.includes('gpt-4o') || m.includes('4o')) return 'gpt-4-turbo'; // GPT-4o uses similar pricing tier

        if (m.includes('gpt-4') && (m.includes('turbo') || m.includes('preview'))) return 'gpt-4-turbo';

        if (m.includes('gpt-4')) return 'gpt-4';

        

        // GPT-3.5 models

        if (m.includes('gpt-3.5') || m.includes('gpt3.5') || m.includes('gpt35')) return 'gpt-3.5-turbo';

        

        // Llama models (Groq and others)

        if (m.includes('llama') && (m.includes('70b') || m.includes('70'))) return 'groq-llama-3-70b';

        if (m.includes('llama') && (m.includes('8b') || m.includes('8') || m.includes('llama3'))) return 'groq-llama-3-8b';

        if (m.includes('llama')) return 'groq-llama-3-70b'; // Default to 70B for unspecified Llama

        

        // Gemini models

        if (m.includes('gemini') && m.includes('pro')) return 'gpt-4-turbo'; // Similar pricing tier

        if (m.includes('gemini')) return 'gpt-3.5-turbo'; // Flash = cheaper tier

        

        return 'default';

    }



    async getAiModelForEstimation(): Promise<string> {

        const now = Date.now();

        if (this.cachedAiModelForEstimation && now - this.cachedAiModelForEstimation.ts < 60_000) {

            return this.cachedAiModelForEstimation.value;

        }



        try {

            const resp = await this.axios.get('/model-providers');

            const items = resp.data?.data;

            const first = Array.isArray(items) ? items[0] : undefined;

            const model = first?.defaultModel || first?.model || first?.name;

            const normalized = this.normalizeAiModel(model);

            this.cachedAiModelForEstimation = { value: normalized, ts: now };

            return normalized;

        } catch {

            const normalized = 'default';

            this.cachedAiModelForEstimation = { value: normalized, ts: now };

            return normalized;

        }

    }

}

