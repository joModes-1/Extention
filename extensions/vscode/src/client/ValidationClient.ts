import axios, { AxiosInstance } from 'axios';
import { io, Socket } from 'socket.io-client';
import * as vscode from 'vscode';
import { ValidationRequest, ValidationResult, AsyncValidationResponse } from '../types/shared';
import { ConfigurationManager } from '../config/ConfigurationManager';

export class ValidationClient {
    private axios: AxiosInstance;
    private socket?: Socket;
    private config: ConfigurationManager;
    private apiUrl: string;
    private apiKey: string;
    private jobCallbacks: Map<string, (result: ValidationResult) => void> = new Map();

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
            timeout: 60000,  // 60 second timeout for AI processing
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

    async validateSync(request: ValidationRequest): Promise<ValidationResult> {
        const privacyMode = this.config.get('privacyMode');
        const maxIssues = this.config.get('maxIssues');

        const resp = await this.axios.post('/validate/sync', {
            ...request,
            preferences: {
                ...request.preferences,
                privacyMode,
                // Pass undefined if maxIssues is -1 (unlimited)
                maxIssues: maxIssues === -1 ? undefined : maxIssues
            }
        });

        return resp.data?.data ?? resp.data;
    }

    async validateAsync(request: ValidationRequest): Promise<string> {
        const privacyMode = this.config.get('privacyMode');
        const maxIssues = this.config.get('maxIssues');

        const resp = await this.axios.post<AsyncValidationResponse>('/validate/async', {
            ...request,
            preferences: {
                ...request.preferences,
                privacyMode,
                // Pass undefined if maxIssues is -1 (unlimited)
                maxIssues: maxIssues === -1 ? undefined : maxIssues
            }
        });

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
                    timeout: 15000,  // 15 second timeout for complex validation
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
