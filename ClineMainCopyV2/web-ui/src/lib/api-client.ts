/**
 * API Adapter - Bridges VibeSDK API calls to Cline Backend
 * 
 * This adapter provides a compatible interface for VibeSDK's API client
 * while connecting to Cline's REST API endpoints.
 */

const API_BASE = '/api';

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
  const url = `${API_BASE}${endpoint}`;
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

// Repository API
export const repositoryApi = {
  list: () => apiRequest<any[]>('/repos'),
  get: (id: string) => apiRequest<any>(`/repos/${id}`),
  delete: (id: string) => apiRequest<void>(`/repos/${id}`, { method: 'DELETE' }),
  clone: (url: string, name?: string) => 
    apiRequest<any>('/repos/clone', {
      method: 'POST',
      body: JSON.stringify({ url, name }),
    }),
  upload: (formData: FormData) => 
    fetch(`${API_BASE}/repos/upload`, {
      method: 'POST',
      body: formData,
      headers: { 'Authorization': `Bearer ${getAuthToken() || ''}` },
    }).then(r => r.json()),
};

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

// Code Review API
export const reviewApi = {
  scanRepo: (repoId: string, options?: any) =>
    apiRequest<any>(`/review/scan/${repoId}`, {
      method: 'POST',
      body: JSON.stringify(options || {}),
    }),
  reviewFile: (repoId: string, filePath: string, content?: string) =>
    apiRequest<any>(`/review/file`, {
      method: 'POST',
      body: JSON.stringify({ repoId, filePath, content }),
    }),
  applyFix: (repoId: string, filePath: string, fix: any) =>
    apiRequest<any>(`/review/apply-fix`, {
      method: 'POST',
      body: JSON.stringify({ repoId, filePath, fix }),
    }),
  directReview: (content: string, language?: string) =>
    apiRequest<any>(`/review/direct`, {
      method: 'POST',
      body: JSON.stringify({ content, language }),
    }),
  getStats: () => apiRequest<any>('/review/stats'),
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
  health: () => apiRequest<{ status: string; version?: string }>('/health'),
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
  
  // GitHub Export
  initiateGitHubExport: (data: { repositoryName: string; description?: string; isPrivate: boolean; agentId: string }) =>
    apiRequest<any>('/github/export', { method: 'POST', body: JSON.stringify(data) }),
};

export default apiClient;
