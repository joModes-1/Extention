/**
 * API Adapter - Bridges VibeSDK API calls to Cline Backend
 * 
 * This adapter provides a compatible interface for VibeSDK's API client
 * while connecting to Cline's REST API endpoints.
 */

const BACKEND_BASE_URL = import.meta.env.VITE_BACKEND_BASE_URL as string | undefined

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "")
}

function buildUrl(pathname: string, opts?: { api?: boolean }): string {
  const api = opts?.api ?? true
  const prefix = api ? "/api" : ""

  if (!BACKEND_BASE_URL) {
    // Dev: rely on Vite proxy (relative paths)
    return `${prefix}${pathname}`
  }

  const base = normalizeBaseUrl(BACKEND_BASE_URL)
  return `${base}${prefix}${pathname}`
}

export class ApiError extends Error {
  constructor(
    message: string,
    public statusCode?: number,
    public code?: string
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  message?: string;
  error?: string;
}

const AUTH_TOKEN_KEY = 'villa_auth_token';
const REFRESH_TOKEN_KEY = 'villa_refresh_token';

// Get auth token from localStorage
function getAuthToken(): string | null {
  return localStorage.getItem(AUTH_TOKEN_KEY);
}

function getRefreshToken(): string | null {
  return localStorage.getItem(REFRESH_TOKEN_KEY);
}

function storeTokens(token: string, refreshToken?: string) {
  localStorage.setItem(AUTH_TOKEN_KEY, token);
  if (refreshToken) localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
}

function clearTokens() {
  localStorage.removeItem(AUTH_TOKEN_KEY);
  localStorage.removeItem(REFRESH_TOKEN_KEY);
  localStorage.removeItem('villa_user_data');
}

let _isRefreshing = false;
let _refreshQueue: Array<(token: string | null) => void> = [];

async function attemptTokenRefresh(): Promise<string | null> {
  const refreshToken = getRefreshToken();
  if (!refreshToken) return null;

  if (_isRefreshing) {
    return new Promise((resolve) => {
      _refreshQueue.push(resolve);
    });
  }

  _isRefreshing = true;
  try {
    const url = buildUrl('/auth/refresh', { api: true });
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });

    if (!response.ok) {
      _refreshQueue.forEach(r => r(null));
      _refreshQueue = [];
      return null;
    }

    const data = await response.json();
    const newToken = data.token || data.accessToken;
    if (newToken) {
      storeTokens(newToken, data.refreshToken);
      _refreshQueue.forEach(r => r(newToken));
      _refreshQueue = [];
      return newToken;
    }
    _refreshQueue.forEach(r => r(null));
    _refreshQueue = [];
    return null;
  } catch {
    _refreshQueue.forEach(r => r(null));
    _refreshQueue = [];
    return null;
  } finally {
    _isRefreshing = false;
  }
}

// Generic API request function
async function apiRequest<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<ApiResponse<T>> {
  const url = buildUrl(endpoint, { api: true });
  let token = getAuthToken();

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  try {
    const response = await fetch(url, {
      ...options,
      headers,
    });

    if (!response.ok) {
      if (response.status === 401 && !endpoint.includes('/auth/refresh')) {
        // Try to refresh the token before giving up
        const newToken = await attemptTokenRefresh();
        if (newToken) {
          // Retry the original request with the new token
          const retryResponse = await fetch(url, {
            ...options,
            headers: { ...headers, 'Authorization': `Bearer ${newToken}` },
          });
          if (retryResponse.ok) {
            return retryResponse.json();
          }
          if (retryResponse.status === 401) {
            clearTokens();
            window.location.href = '/login';
            throw new ApiError('Unauthorized', 401, 'UNAUTHORIZED');
          }
          const retryError = await retryResponse.json().catch(() => ({}));
          throw new ApiError(
            retryError.message || retryError.error || `HTTP ${retryResponse.status}`,
            retryResponse.status,
            retryError.code
          );
        }
        // Refresh failed — log out
        clearTokens();
        window.location.href = '/login';
        throw new ApiError('Unauthorized', 401, 'UNAUTHORIZED');
      }

      const errorData = await response.json().catch(() => ({}));
      throw new ApiError(
        errorData.message || errorData.error || `HTTP ${response.status}`,
        response.status,
        errorData.code
      );
    }

    const data = await response.json();
    return data;
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }
    throw new ApiError(
      error instanceof Error ? error.message : 'Network error',
      undefined,
      'NETWORK_ERROR'
    );
  }
}

// Repository API - matching real backend endpoints
export const repositoryApi = {
  list: () => apiRequest<{ repositories: any[] }>('/repos'),
  get: (id: string) => apiRequest<any>(`/repos/${id}`),
  delete: (id: string) => apiRequest<void>(`/repos/${id}`, { method: 'DELETE' }),
  // GitHub clone with owner/repo format
  clone: (owner: string, repo: string, branch?: string, token?: string) =>
    apiRequest<any>('/repos/github/clone', {
      method: 'POST',
      body: JSON.stringify({ owner, repo, branch: branch || 'main', token }),
    }),
  // Zip upload
  upload: (formData: FormData) =>
    fetch(buildUrl('/repos/zip/upload', { api: true }), {
      method: 'POST',
      body: formData,
      headers: { 'Authorization': `Bearer ${getAuthToken() || ''}` },
    }).then(r => r.json()),
  // Get file content
  getFile: async (repoId: string, filePath: string) => {
    const url = buildUrl(
      `/repos/${repoId}/file?path=${encodeURIComponent(filePath)}&t=${Date.now()}`,
      { api: true }
    );
    const token = getAuthToken();

    const response = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });

    if (!response.ok) {
      if (response.status === 401) {
        const newToken = await attemptTokenRefresh();
        if (newToken) {
          const retry = await fetch(url, {
            method: 'GET',
            cache: 'no-store',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${newToken}` },
          });
          if (retry.ok) return (await retry.json()) as ApiResponse<{ content: string; filePath: string }>;
        }
        clearTokens();
        window.location.href = '/login';
        throw new ApiError('Unauthorized', 401, 'UNAUTHORIZED');
      }

      const errorData = await response.json().catch(() => ({}));
      throw new ApiError(
        errorData.message || errorData.error || `HTTP ${response.status}`,
        response.status,
        errorData.code
      );
    }

    return (await response.json()) as ApiResponse<{ content: string; filePath: string }>;
  },
  // Save file content
  saveFile: (repoId: string, filePath: string, content: string) =>
    apiRequest<{ filePath: string; message: string }>(
      `/repos/${repoId}/file`,
      {
        method: 'PUT',
        body: JSON.stringify({ path: filePath, content }),
      }
    ),
  // List repo files
  listFiles: (repoId: string) =>
    apiRequest<{ files: string[] }>(`/repos/${repoId}/files`),
};

// GitHub OAuth API
export const githubApi = {
  // Check GitHub connection status
  getStatus: () => apiRequest<{ connected: boolean; connectedAt?: string }>('/github/status'),
  // List user's GitHub repos
  listRepos: () => apiRequest<{ id: number; name: string; fullName: string; description: string; private: boolean; url: string; cloneUrl: string; defaultBranch: string; updatedAt: string }[]>('/github/repos'),
  // Connect GitHub (opens OAuth popup)
  connect: () => {
    const width = 500
    const height = 600
    const left = window.screenX + (window.outerWidth - width) / 2
    const top = window.screenY + (window.outerHeight - height) / 2
    const token = getAuthToken()
    const authUrl = buildUrl('/github/auth', { api: true }) + (token ? `?token=${encodeURIComponent(token)}` : '')
    const popup = window.open(
      authUrl,
      'github-oauth',
      `width=${width},height=${height},left=${left},top=${top},popup=1`
    )
    return popup
  },
}

// Task API
export const taskApi = {
	getMessages: (taskId: string) => apiRequest<{ messages: any[] }>(`/tasks/${taskId}/messages`),
}

async function apiRequestText(endpoint: string, options: RequestInit = {}): Promise<string> {
	const url = buildUrl(endpoint, { api: true })
	const token = getAuthToken()

	const headers: Record<string, string> = {
		...((options.headers as Record<string, string>) || {}),
	}
	if (token) {
		headers['Authorization'] = `Bearer ${token}`
	}

	const response = await fetch(url, {
		...options,
		headers,
	})

	if (!response.ok) {
		const errorData = await response.json().catch(() => ({}))
		throw new ApiError(errorData.message || `HTTP ${response.status}`, response.status, errorData.code)
	}

	return response.text()
}

export type WorkspaceStatus = 'starting' | 'running' | 'stopped' | 'error' | 'terminating' | 'deleting';

export interface Workspace {
  workspaceId: string;
  name: string;
  status: WorkspaceStatus;
  createdAt: string;
  language?: string;
  repoId?: string;
}

export interface ExecutionResult {
  executionId: string;
  status: 'success' | 'error' | 'timeout';
  stdout: string;
  stderr: string;
  exitCode: number;
  duration: number;
}

// Workspace API
export const workspaceApi = {
  list: () => apiRequest<{ workspaces: Workspace[] }>('/workspaces'),
  get: (id: string) => apiRequest<Workspace>(`/workspaces/${id}`),
  create: (data: any) => apiRequest<Workspace>('/workspaces', { method: 'POST', body: JSON.stringify(data) }),
  createFromRepo: (data: any) => apiRequest<Workspace>('/workspaces/from-repo', { method: 'POST', body: JSON.stringify(data) }),
  start: (id: string) => apiRequest<Workspace>(`/workspaces/${id}/start`, { method: 'POST' }),
  stop: (id: string) => apiRequest<Workspace>(`/workspaces/${id}/stop`, { method: 'POST' }),
  delete: (id: string) => apiRequest<void>(`/workspaces/${id}`, { method: 'DELETE' }),
  execute: (id: string, data: any) => apiRequest<ExecutionResult>(`/workspaces/${id}/execute`, { method: 'POST', body: JSON.stringify(data) }),
  getTemplates: () => apiRequest<{ templates: any[] }>('/workspaces/templates/devfiles'),
};

// Code Review API - matching real backend endpoints
export const reviewApi = {
  // Scan entire repository
  scanRepo: (repoId: string, maxFiles?: number) =>
    apiRequest<any>(`/repos/${repoId}/scan`, {
      method: 'POST',
      body: JSON.stringify({ maxFiles: maxFiles || 50 }),
    }),
  // Review specific file
  reviewFile: (repoId: string, filePath: string) =>
    apiRequest<any>(`/repos/${repoId}/review`, {
      method: 'POST',
      body: JSON.stringify({ filePath }),
    }),
  // Apply fix to file (legacy direct fix)
  applyFix: (repoId: string, filePath: string, fix: any) =>
    apiRequest<any>(`/repos/${repoId}/fix`, {
      method: 'POST',
      body: JSON.stringify({ filePath, fix }),
    }),
  // Start AI-powered auto-fix via Cline backend task
  autofix: (repoId: string, issue: any) =>
    apiRequest<{ taskId: string }>(`/repos/${repoId}/autofix`, {
      method: 'POST',
      body: JSON.stringify({ issue }),
    }),
  // Direct review without repo
  directReview: (content: string, fileName: string, language?: string) =>
    apiRequest<any>(`/review/direct`, {
      method: 'POST',
      body: JSON.stringify({ content, fileName, language }),
    }),
  getStats: () => apiRequest<any>('/stats'),
  clearCache: () => apiRequest<void>('/review/cache', { method: 'DELETE' }),
};

// Auth API
export const authApi = {
  getProfile: (refresh = false) =>
    apiRequest<{ user: any; sessionId?: string }>(`/auth/profile${refresh ? '?refresh=1' : ''}`),
  loginWithEmail: (credentials: { email: string; password: string }) =>
    apiRequest<{ user: any; token: string; refreshToken: string; sessionId: string; expiresAt?: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(credentials),
    }),
  register: (data: { email: string; password: string; name?: string }) =>
    apiRequest<{ user: any; token: string; refreshToken: string; sessionId: string; expiresAt?: string }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  refreshTokens: (refreshToken: string) =>
    apiRequest<{ token: string; refreshToken: string; expiresAt?: number }>('/auth/refresh', {
      method: 'POST',
      body: JSON.stringify({ refreshToken }),
    }),
  logout: () => apiRequest<void>('/auth/logout', { method: 'POST' }),
  getAuthProviders: () =>
    apiRequest<{ providers: any; hasOAuth: boolean; requiresEmailAuth: boolean }>('/auth/providers'),
};

// AI Chat API
export const chatApi = {
  send: (messages: { role: string; content: string }[], fileContext?: string, fileName?: string) =>
    apiRequest<{ content: string }>('/chat', {
      method: 'POST',
      body: JSON.stringify({ messages, fileContext, fileName }),
    }),
};

// ─── Villa Audit API ─────────────────────────────────────────────────────────
// Backend endpoint is gated behind AUDIT_ENABLED=true on the server.
// Call auditApi.run() once that flag is set and the UI is wired up.
export const auditApi = {
  run: (repoId: string, skipParsers?: string[]) =>
    apiRequest<AuditReport>(`/audit/${repoId}`, {
      method: 'POST',
      body: JSON.stringify({ skipParsers }),
    }),
  getReport: (repoId: string) =>
    apiRequest<AuditReport>(`/audit/${repoId}`),
};

// ─── Unified Validate API ────────────────────────────────────────────────────
// Runs the static AuditEngine + the AI compliance scan in parallel, merges
// findings, drops anything without a file citation, dedupes by
// file::line::ruleId, and tags every issue with a `source` field.
// One call → one combined report. Same UI flow as the old `/scan`, just
// with richer issue shape and per-platform store-readiness score.
export interface ValidateIssue {
  id: string;
  source: 'audit-static' | 'scan-ai';
  file: string;
  line: number;
  column?: number;
  severity: 'error' | 'warning' | 'info' | 'hint';
  type: string;
  ruleId: string;
  category?: 'SECURITY' | 'COMPLIANCE' | 'PERMISSIONS' | 'CONTENT' | 'QUALITY' | 'CONFIGURATION' | 'DEPENDENCIES';
  storeRule?: string;
  message: string;
  description?: string;
  code?: string;
  suggestion?: string;
  suggestedFix?: { description: string; replacement: string };
  fixed?: boolean;
}

export interface ValidateReport {
  repoId: string;
  issues: ValidateIssue[];
  summary: {
    totalFiles: number;
    filesWithIssues: number;
    criticalCount: number;
    warningCount: number;
    infoCount: number;
    auditFindings: number;
    scanFindings: number;
    droppedNoFile: number;
    storeReady: boolean;
  };
  scores: { android?: number; ios?: number; overall: number };
  platform: { primary: string; targets: string[]; confidence: string; indicators: string[] } | null;
  completedAt: string;
  partial: { auditFailed: boolean; scanFailed: boolean };
}

export const validateApi = {
  run: (repoId: string, opts?: { maxFiles?: number; maxFileSize?: number; skipParsers?: string[] }) =>
    apiRequest<ValidateReport>(`/repos/${repoId}/validate`, {
      method: 'POST',
      body: JSON.stringify(opts ?? {}),
    }),
};

// Shared type re-exported so UI components can import from api-client
export interface AuditFinding {
  id: string;
  severity: 'BLOCKER' | 'WARNING' | 'INFO';
  category: 'PERMISSIONS' | 'DEPENDENCIES' | 'CONTENT' | 'COMPLIANCE' | 'SECURITY' | 'CONFIGURATION';
  platform: string;
  title: string;
  description: string;
  file?: string;
  line?: number;
  value?: string;
  fixSuggestion: string;
  storeRule?: string;
}

export interface AuditReport {
  repoId: string;
  scannedAt: string;
  durationMs: number;
  platform: { primary: string; targets: string[]; confidence: string; indicators: string[] };
  scores: { android?: number; ios?: number; overall: number };
  findings: AuditFinding[];
  summary: { blockers: number; warnings: number; info: number; storeReady: boolean };
  parsersRun: string[];
}

// Health/Status API
export const statusApi = {
  health: async () => {
    const response = await fetch(buildUrl('/health', { api: false }))
    const data = await response.json()
    return { success: true, data }
  },
  stats: () => apiRequest<any>('/stats'),
};

// Unified API Client (matches VibeSDK's apiClient interface)
export const apiClient = {
  // Auth
  getProfile: authApi.getProfile,
  loginWithEmail: authApi.loginWithEmail,
  register: authApi.register,
  logout: authApi.logout,
  getAuthProviders: authApi.getAuthProviders,
  
  // Repositories
  listRepos: repositoryApi.list,
  getRepo: repositoryApi.get,
  deleteRepo: repositoryApi.delete,
  cloneRepo: repositoryApi.clone,
  uploadRepo: repositoryApi.upload,
  getRepoFile: repositoryApi.getFile,
  saveRepoFile: repositoryApi.saveFile,
  listRepoFiles: repositoryApi.listFiles,
  
  // Workspaces
  listWorkspaces: workspaceApi.list,
  getWorkspace: workspaceApi.get,
  createWorkspace: workspaceApi.create,
  createWorkspaceFromRepo: workspaceApi.createFromRepo,
  startWorkspace: workspaceApi.start,
  stopWorkspace: workspaceApi.stop,
  deleteWorkspace: workspaceApi.delete,
  executeCode: workspaceApi.execute,
  getWorkspaceTemplates: workspaceApi.getTemplates,
  
  // Code Review
  scanRepository: reviewApi.scanRepo,
  reviewFile: reviewApi.reviewFile,
  applyFix: reviewApi.applyFix,
  autofix: reviewApi.autofix,
  getTaskMessages: taskApi.getMessages,
  getAutofixDiffText: (repoId: string, taskId: string, filePath: string) =>
    apiRequestText(`/repos/${repoId}/autofix/${taskId}/diff?file=${encodeURIComponent(filePath)}`),
  getAutofixSnapshot: (repoId: string, taskId: string, filePath: string) =>
    apiRequest<{ filePath: string; originalContent: string }>(
      `/repos/${repoId}/autofix/${taskId}/snapshot?file=${encodeURIComponent(filePath)}`,
    ),
  acceptAutofix: (repoId: string, taskId: string, filePath: string) =>
    apiRequest<{ accepted: boolean }>(
      `/repos/${repoId}/autofix/${taskId}/accept?file=${encodeURIComponent(filePath)}`,
      { method: 'POST' },
    ),
  rejectAutofix: (repoId: string, taskId: string, filePath: string) =>
    apiRequest<{ rejected: boolean }>(
      `/repos/${repoId}/autofix/${taskId}/reject?file=${encodeURIComponent(filePath)}`,
      { method: 'POST' },
    ),
  directReview: reviewApi.directReview,
  getReviewStats: reviewApi.getStats,
  clearReviewCache: reviewApi.clearCache,
  
  // Status
  health: statusApi.health,
  stats: statusApi.stats,
  
  // Analytics
  getUserAnalytics: (userId: string, days?: number) => 
    apiRequest<any>(`/analytics/user/${userId}${days ? `?days=${days}` : ''}`),
  getAgentAnalytics: (agentId: string, days?: number) =>
    apiRequest<any>(`/analytics/agent/${agentId}${days ? `?days=${days}` : ''}`),
  
  // Apps
  getAppDetails: (appId: string) =>
    apiRequest<any>(`/apps/${appId}`),
  toggleFavorite: (appId: string) =>
    apiRequest<{ isFavorite: boolean }>(`/apps/${appId}/favorite`, { method: 'POST' }),
  getUserAppsWithPagination: (params: Record<string, unknown>) =>
    apiRequest<any>(`/apps/user?${new URLSearchParams(params as Record<string, string>).toString()}`),
  getPublicApps: (params: Record<string, unknown>) =>
    apiRequest<any>(`/apps/public?${new URLSearchParams(params as Record<string, string>).toString()}`),
  
  // Platform
  getPlatformStatus: (_refresh?: boolean) =>
    apiRequest<any>('/platform/status'),
  
  // User Stats
  getUserStats: () =>
    apiRequest<any>('/user/stats'),
  getUserActivity: () =>
    apiRequest<any>('/user/activity'),
  
  // API Keys management
  getApiKeys: () => apiRequest<Record<string, string>>('/user/apikeys'),
  saveApiKey: (provider: string, apiKey: string) =>
    apiRequest<void>('/user/apikeys', {
      method: 'POST',
      body: JSON.stringify({ provider, apiKey }),
    }),
  deleteApiKey: (provider: string) =>
    apiRequest<void>(`/user/apikeys/${provider}`, { method: 'DELETE' }),
  
  // Code Review Settings
  getCodeReviewSettings: () =>
    apiRequest<{ apiProvider: string; apiModel: string; apiKeyConfigured: boolean }>('/code-review/settings'),
  configureApi: (apiProvider: string, apiKey: string, apiModel?: string) =>
    apiRequest<{ success: boolean; message: string }>('/code-review/configure-api', {
      method: 'POST',
      body: JSON.stringify({ apiProvider, apiKey, apiModel }),
    }),
  validateApi: () =>
    apiRequest<{ valid: boolean; message: string; provider?: string; model?: string }>('/code-review/validate-api'),
  
  // GitHub Export
  initiateGitHubExport: (options: { 
    repositoryName: string; 
    description?: string; 
    isPrivate?: boolean; 
    agentId?: string 
  }) => apiRequest<{ 
    authUrl?: string; 
    repositoryUrl?: string; 
    alreadyExists?: boolean; 
    existingRepositoryUrl?: string; 
    skippedOAuth?: boolean;
  }>('/github/export', {
    method: 'POST',
    body: JSON.stringify(options),
  }),
  
  // User Repository Persistence
  getUserRepositories: () =>
    apiRequest<{ repositories: any[] }>('/user/repos'),
  saveUserRepository: (repo: any) =>
    apiRequest<{ repository: any; message: string }>('/user/repos', {
      method: 'POST',
      body: JSON.stringify(repo),
    }),
  updateUserRepository: (repoId: string, updates: any) =>
    apiRequest<{ repository: any }>(`/user/repos/${repoId}`, {
      method: 'PATCH',
      body: JSON.stringify(updates),
    }),
  deleteUserRepository: (repoId: string) =>
    apiRequest<void>(`/user/repos/${repoId}`, { method: 'DELETE' }),
  syncRepositories: (repositories: any[]) =>
    apiRequest<{ added: number; updated: number; failed: number; repositories: any[] }>('/user/repos/sync', {
      method: 'POST',
      body: JSON.stringify({ repositories }),
    }),
  getRestoreRequest: () =>
    apiRequest<{ needsRestore: boolean; repositories: any[]; message: string }>('/user/repos/restore-request'),
};

export default apiClient;
