import axios, { AxiosInstance } from 'axios';
import { io, Socket } from 'socket.io-client';
import * as vscode from 'vscode';
import { ValidationRequest, ValidationResult, AsyncValidationResponse, ValidationOptions } from '../types/shared';
import { ConfigurationManager } from '../config/ConfigurationManager';

export class ValidationClient {
    private axios: AxiosInstance;
    private socket?: Socket;
    private config: ConfigurationManager;
    private apiUrl: string;
    private apiKey: string;
    private jobCallbacks: Map<string, (result: ValidationResult) => void> = new Map();
    private rateLimitedUntilMs: number = 0;
    private lastRateLimitNoticeMs: number = 0;

    constructor(config: ConfigurationManager) {
        this.config = config;
        this.apiUrl = config.get('apiUrl') as string;
        // Use 'test-api-key' in development if no key is configured
        this.apiKey = config.get('apiKey') as string || 'test-api-key';

        this.axios = axios.create({
            baseURL: `${this.apiUrl}/api/v1`,
            headers: {
                'X-API-Key': this.apiKey
            },
            timeout: 0,  // 60 second timeout for AI processing
            validateStatus: (status) => status < 500  // Don't throw on 4xx errors
        });

        // Defer interceptor registration to avoid blocking
        setImmediate(() => {
            this.axios.interceptors.response.use(
                response => response,
                error => {
                    if (error?.response?.status === 401) {
                        vscode.window.showErrorMessage('Authentication failed. Please check your API key.');
                    } else if (error?.response?.status === 429) {
                        vscode.window.showWarningMessage('Rate limit exceeded. Please try again later.');
                    }
                    return Promise.reject(error);
                }
            );
        });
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

    async validateSync(request: ValidationRequest): Promise<ValidationResult> {
        this.throwIfRateLimited();
        const privacyMode = this.config.get('privacyMode');
        const maxIssues = this.config.get('maxIssues');

        // Detect large files (>15 functions) and enable chunked mode
        const functionCount = this.countFunctions(request.content, request.language);
        const shouldUseChunkedMode = functionCount > 15;

        if (shouldUseChunkedMode) {
            console.log(`[ValidationClient] Large file detected (${functionCount} functions), enabling chunked progressive validation`);
        }

        const resp = await this.axios.post('/validate/sync', {
            ...request,
            preferences: {
                ...request.preferences,
                privacyMode,
                // Pass undefined if maxIssues is -1 (unlimited)
                maxIssues: maxIssues === -1 ? undefined : maxIssues
            },
            options: {
                ...request.options,
                chunkedMode: shouldUseChunkedMode
            }
        });

        if (resp.status === 429) {
            return this.handle429AndThrow(resp);
        }

        // If backend returns a structured error payload, surface it as an exception
        const payload = (resp as any)?.data;
        if (payload && payload.success === false) {
            const msg = payload?.error?.message || payload?.data?.message || 'Validation failed';
            const err: any = new Error(msg);
            err.status = resp.status;
            throw err;
        }

        return payload?.data ?? payload;
    }

    private countFunctions(content: string, language?: string): number {
        // Count function declarations, expressions, and arrow functions
        let count = 0;
        
        // Match various function patterns
        const patterns = [
            /function\s+\w+\s*\(/g,           // function declarations
            /const\s+\w+\s*=\s*function/g,   // const x = function
            /const\s+\w+\s*=\s*\(/g,          // const x = (...
            /let\s+\w+\s*=\s*function/g,     // let x = function  
            /let\s+\w+\s*=\s*\(/g,           // let x = (...
            /var\s+\w+\s*=\s*function/g,     // var x = function
            /\w+\s*:\s*function/g,           // method: function
            /\w+\s*\([^)]*\)\s*=>/g,         // arrow functions with params
            /async\s+function/g,             // async functions
            /async\s+\w+\s*\(/g,              // async arrow/declarations
        ];

        for (const pattern of patterns) {
            const matches = content.match(pattern);
            if (matches) {
                count += matches.length;
            }
        }

        // For TypeScript, also count interface methods and class methods
        if (language === 'typescript' || language === 'ts') {
            const tsPatterns = [
                /\w+\s*\([^)]*\)\s*:\s*\w+/g,  // method(): type
                /constructor\s*\(/g,             // constructor
            ];
            for (const pattern of tsPatterns) {
                const matches = content.match(pattern);
                if (matches) {
                    count += matches.length;
                }
            }
        }

        return count;
    }

    async validateAsync(request: ValidationRequest): Promise<string> {
        this.throwIfRateLimited();
        const privacyMode = this.config.get('privacyMode');
        const maxIssues = this.config.get('maxIssues');

        // Detect large files (>15 functions) and enable chunked mode
        const functionCount = this.countFunctions(request.content, request.language);
        const shouldUseChunkedMode = functionCount > 15;

        if (shouldUseChunkedMode) {
            console.log(`[ValidationClient] Large file detected (${functionCount} functions), enabling chunked progressive validation (async)`);
        }

        const resp = await this.axios.post<AsyncValidationResponse>('/validate/async', {
            ...request,
            preferences: {
                ...request.preferences,
                privacyMode,
                // Pass undefined if maxIssues is -1 (unlimited)
                maxIssues: maxIssues === -1 ? undefined : maxIssues
            },
            options: {
                ...request.options,
                chunkedMode: shouldUseChunkedMode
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

    async enableAutoFix(watchPaths: string[]): Promise<any> {
        const resp = await this.axios.post('/auto-fix/enable', { watchPaths });
        return resp.data;
    }

    async disableAutoFix(): Promise<any> {
        const resp = await this.axios.post('/auto-fix/disable');
        return resp.data;
    }

    async getAutoFixStatus(): Promise<any> {
        const resp = await this.axios.get('/auto-fix/status');
        return resp.data;
    }

    async clearAutoFixQueue(): Promise<any> {
        const resp = await this.axios.post('/auto-fix/clear-queue');
        return resp.data;
    }

    async getAutoFixHistory(file?: string): Promise<any> {
        const resp = await this.axios.get('/auto-fix/history', {
            params: file ? { file } : undefined
        });
        return resp.data;
    }

    async applyFixes(filePath: string, issues: any[], content?: string): Promise<any> {
        console.log('[ValidationClient] Applying fixes to:', filePath);
        console.log('[ValidationClient] Number of issues:', issues.length);
        console.log('[ValidationClient] Content provided:', content ? 'YES' : 'NO (will read from disk)');
        
        const resp = await this.axios.post('/apply-fix', {
            filePath,
            issues,
            content, // Send the actual content from editor
            mode: 'sequential',
            source: 'vscode-extension'
        });
        
        console.log('[ValidationClient] Apply fixes response:', resp.data);
        
        // Log detailed error info if fixes failed
        if (!resp.data.success) {
            console.error('[ValidationClient] Fix application failed!');
            console.error('[ValidationClient] Error message:', resp.data.data?.message || resp.data.error);
            console.error('[ValidationClient] Full response:', JSON.stringify(resp.data, null, 2));
        }
        
        return resp.data;
    }

    connectWebSocket(): void {
        // Non-blocking WebSocket connection
        setImmediate(() => {
            try {
                this.socket = io(this.apiUrl, {
                    transports: ['websocket'],
                    extraHeaders: { 'X-API-Key': this.apiKey },
                    reconnection: true,
                    reconnectionAttempts: 3,
                    reconnectionDelay: 1000,
                    timeout: 0,  // 15 second timeout for complex validation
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
