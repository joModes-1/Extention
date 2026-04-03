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

// Get auth token from localStorage
function getAuthToken(): string | null {
  return localStorage.getItem('villa_auth_token');
}

// Generic API request function
async function apiRequest<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<ApiResponse<T>> {
  const url = buildUrl(endpoint, { api: true });
  const token = getAuthToken();
  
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
      if (response.status === 401) {
        // Handle unauthorized - clear token and reload
        localStorage.removeItem('villa_auth_token');
        window.location.href = '/login';
        throw new ApiError('Unauthorized', 401, 'UNAUTHORIZED');
      }
      
      const errorData = await response.json().catch(() => ({}));
      throw new ApiError(
        errorData.message || `HTTP ${response.status}`,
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
  getFile: (repoId: string, filePath: string) =>
    apiRequest<{ content: string; filePath: string }>(
      `/repos/${repoId}/file?path=${encodeURIComponent(filePath)}`
    ),
  // List repo files
  listFiles: (repoId: string) =>
    apiRequest<{ files: string[] }>(`/repos/${repoId}/files`),
};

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
    apiRequest<{ user: any; token: string; sessionId: string; expiresAt?: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(credentials),
    }),
  register: (data: { email: string; password: string; name?: string }) =>
    apiRequest<{ user: any; token: string; sessionId: string; expiresAt?: string }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  logout: () => apiRequest<void>('/auth/logout', { method: 'POST' }),
  getAuthProviders: () =>
    apiRequest<{ providers: any; hasOAuth: boolean; requiresEmailAuth: boolean }>('/auth/providers'),
};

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
};

export default apiClient;
