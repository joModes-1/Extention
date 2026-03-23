/**
 * API Types - Shared type definitions for the web-ui
 */

// ============================================================================
// User & Auth Types
// ============================================================================

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  avatar?: string;
  createdAt: string;
  isAnonymous: boolean;
  organizations?: Array<{
    active: boolean;
    memberId: string;
    name: string;
    organizationId: string;
    roles: string[];
  }>;
}

// ============================================================================
// App Types
// ============================================================================

export interface AppBase {
  id: string;
  name: string;
  title?: string;  // Alias for name, used by some components
  description?: string;
  icon?: string;
  url?: string;
  createdAt?: string;
  updatedAt?: string;
  visibility?: 'private' | 'team' | 'board' | 'public';
}

export interface AppWithFavoriteStatus extends AppBase {
  isFavorite?: boolean;
  favoriteCount?: number;
}

export interface AppDetailsData extends AppBase {
  owner?: AuthUser;
  stats?: AppStats;
  framework?: string;
  visibility?: 'public' | 'private';
  repositoryUrl?: string;
}

export interface AppWithUserAndStats extends AppWithFavoriteStatus {
  owner: AuthUser;
  stats: AppStats;
}

export interface EnhancedAppData extends AppWithFavoriteStatus {
  user?: AuthUser;
  stats?: AppStats;
  tags?: string[];
}

export interface AppStats {
  views: number;
  likes: number;
  runs: number;
  deployments?: number;
}

// ============================================================================
// Pagination Types
// ============================================================================

export type TimePeriod = 'all' | 'day' | 'week' | 'month' | 'year';
export type AppSortOption = 'recent' | 'popular' | 'name' | 'likes' | 'runs';

export interface PaginationInfo {
  limit: number;
  offset: number;
  total: number;
  hasMore: boolean;
}

export interface PaginatedAppsParams {
  page?: number;
  limit?: number;
  sort?: AppSortOption;
  period?: TimePeriod;
  framework?: string;
  search?: string;
  visibility?: string;
}

// ============================================================================
// Analytics Types
// ============================================================================

export interface UserAnalyticsResponseData {
  userId: string;
  totalApps: number;
  totalRuns: number;
  totalViews: number;
  totalLikes: number;
  period: TimePeriod;
  appsCreated?: number;
  appsDeployed?: number;
  // Additional fields used by analytics utils
  totalCost?: number;
  tokensIn?: number;
  tokensOut?: number;
  totalRequests?: number;
  lastRequestAt?: string;
}

export interface AgentAnalyticsResponseData {
  agentId: string;
  totalInteractions: number;
  totalTokensUsed: number;
  averageResponseTime: number;
  period: TimePeriod;
  successRate?: number;
  // Additional fields used by analytics utils
  totalCost?: number;
  tokensIn?: number;
  tokensOut?: number;
  totalRequests?: number;
  lastRequestAt?: string;
}

export interface UserStats {
  userId: string;
  totalApps: number;
  totalWorkspaces: number;
  totalRuns: number;
  storageUsed: number;
  apiCalls: number;
}

export interface UserActivity {
  id: string;
  type: string;
  timestamp: string;
  metadata?: Record<string, unknown>;
}

// ============================================================================
// Platform Status Types
// ============================================================================

export interface PlatformStatusData {
  globalUserMessage: string;
  changeLogs: string;
  hasActiveMessage: boolean;
  maintenanceMode?: boolean;
  version?: string;
}

// ============================================================================
// GitHub Export Types
// ============================================================================

export interface GitHubExportOptions {
  repositoryName: string;
  description?: string;
  isPrivate: boolean;
  includeReadme?: boolean;
  license?: string;
}

export interface GitHubExportResult {
  success: boolean;
  repositoryUrl?: string;
  error?: string;
  repositoryAlreadyExists?: boolean;
  existingRepositoryUrl?: string;
}

// ============================================================================
// WebSocket Types
// ============================================================================

type WebSocketMessageType = 
  | 'github_export_progress'
  | 'workspace_update'
  | 'agent_message'
  | 'system_notification';

export interface WebSocketMessageData<T extends WebSocketMessageType = WebSocketMessageType> {
  type?: T;
  timestamp?: string;
  message?: string;
  step?: string;
  progress?: number;
  data?: Record<string, unknown>;
}

// ============================================================================
// File Types
// ============================================================================

export interface FileType {
  filePath: string;
  content: string;
  language?: string;
  isGenerated?: boolean;
}

// ============================================================================
// Image Types
// ============================================================================

export const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // 5MB
export const MAX_IMAGES_PER_MESSAGE = 5;
export const SUPPORTED_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
];

export interface ImageAttachment {
  id: string;
  filename: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp';
  base64Data: string;
  size: number;
  dimensions?: {
    width: number;
    height: number;
  };
}

export function isSupportedImageType(mimeType: string): boolean {
  return SUPPORTED_IMAGE_MIME_TYPES.includes(mimeType);
}

// ============================================================================
// API Response Types
// ============================================================================

export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  message?: string;
  error?: {
    message: string;
    code?: string;
    status?: number;
  };
}

export interface ApiError extends Error {
  statusCode?: number;
  code?: string;
}
