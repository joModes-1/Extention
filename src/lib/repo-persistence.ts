/**
 * Repository Persistence Service
 * 
 * Architecture:
 * - Anonymous users: repos stored in localStorage (temporary)
 * - Logged-in users: repos synced to DB (persistent)
 * - On login: localStorage repos synced to DB, then DB repos restored
 * - On logout: repos remain in DB for next login
 * 
 * Auto-restore flow:
 * 1. User logs in -> check DB for repo metadata
 * 2. For each repo in DB, check if exists in repo storage
 * 3. If missing -> trigger re-clone in background
 * 4. Show restoration status to user
 */

import { apiClient } from '@/lib/api-client';

const TEMP_REPOS_KEY = 'villa_temp_repositories';
const RESTORATION_STATUS_KEY = 'villa_repo_restoration_status';

export interface RepositoryMetadata {
  repoId: string;
  name: string;
  url: string;
  owner?: string;
  repo?: string;
  branch: string;
  source: 'github' | 'zip' | 'local';
  isActive: boolean;
  lastSyncedAt?: string;
  fileCount?: number;
  language?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface RestorationStatus {
  isRestoring: boolean;
  total: number;
  completed: number;
  failed: number;
  currentRepo?: string;
  errors: string[];
}

/**
 * Save repository to temporary localStorage (for anonymous users)
 */
export function saveTempRepository(repo: RepositoryMetadata): void {
  try {
    const existing = getTempRepositories();
    const index = existing.findIndex(r => r.repoId === repo.repoId);
    
    if (index >= 0) {
      existing[index] = { ...repo, updatedAt: new Date().toISOString() };
    } else {
      existing.push({ ...repo, createdAt: new Date().toISOString() });
    }
    
    localStorage.setItem(TEMP_REPOS_KEY, JSON.stringify(existing));
  } catch (error) {
    console.error('Failed to save temp repository:', error);
  }
}

/**
 * Get all temporary repositories from localStorage
 */
export function getTempRepositories(): RepositoryMetadata[] {
  try {
    const data = localStorage.getItem(TEMP_REPOS_KEY);
    return data ? JSON.parse(data) : [];
  } catch {
    return [];
  }
}

/**
 * Remove a temporary repository
 */
export function removeTempRepository(repoId: string): void {
  try {
    const existing = getTempRepositories();
    const filtered = existing.filter(r => r.repoId !== repoId);
    localStorage.setItem(TEMP_REPOS_KEY, JSON.stringify(filtered));
  } catch (error) {
    console.error('Failed to remove temp repository:', error);
  }
}

/**
 * Clear all temporary repositories
 */
export function clearTempRepositories(): void {
  localStorage.removeItem(TEMP_REPOS_KEY);
}

/**
 * Sync temporary repositories to database (called on login)
 */
export async function syncTempReposToDB(): Promise<{
  success: boolean;
  added: number;
  updated: number;
  failed: number;
}> {
  const tempRepos = getTempRepositories();
  
  if (tempRepos.length === 0) {
    return { success: true, added: 0, updated: 0, failed: 0 };
  }
  
  try {
    const response = await apiClient.syncRepositories?.(tempRepos);
    
    if (response?.success) {
      // Clear temp storage after successful sync
      clearTempRepositories();
      return {
        success: true,
        added: response.data?.added || 0,
        updated: response.data?.updated || 0,
        failed: response.data?.failed || 0
      };
    }
    
    return { success: false, added: 0, updated: 0, failed: tempRepos.length };
  } catch (error) {
    console.error('Failed to sync repos to DB:', error);
    return { success: false, added: 0, updated: 0, failed: tempRepos.length };
  }
}

/**
 * Get user's repositories from database
 */
export async function getUserRepositories(): Promise<RepositoryMetadata[]> {
  try {
    const response = await apiClient.getUserRepositories?.();
    const repos = response?.data?.repositories || [];
    return repos.map((r: any) => ({
      ...r,
      repoId: r.repoId || r.id,
    }));
  } catch (error) {
    console.error('Failed to get user repositories:', error);
    return [];
  }
}

/**
 * Check if a repository needs to be restored (missing from storage but in DB)
 */
export async function checkRepoNeedsRestore(repo: RepositoryMetadata): Promise<boolean> {
  if (!repo?.repoId) return true
  try {
    // Try to get repo files - if it fails, repo needs restoration
    const response = await apiClient.listRepoFiles?.(repo.repoId);
    return !response?.success;
  } catch {
    return true;
  }
}

/**
 * Restore a single repository by re-cloning
 */
export async function restoreRepository(
  repo: RepositoryMetadata
): Promise<{ success: boolean; error?: string }> {
  if (!repo.owner || !repo.repo) {
    return { 
      success: false, 
      error: `Cannot restore ${repo.name}: missing owner/repo info` 
    };
  }
  
  try {
    const response = await apiClient.cloneRepo?.(
      repo.owner, 
      repo.repo, 
      repo.branch
    );
    
    if (response?.success) {
      // Update last synced time in DB
      await apiClient.updateUserRepository?.(repo.repoId, {
        lastSyncedAt: new Date().toISOString(),
        isActive: true
      });
      
      return { success: true };
    }
    
    return { 
      success: false, 
      error: response?.message || `Failed to restore ${repo.name}` 
    };
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : 'Unknown error';
    return { 
      success: false, 
      error: `Failed to restore ${repo.name}: ${errorMsg}` 
    };
  }
}

/**
 * Restore all missing repositories
 * This should be called after login
 */
export async function restoreAllRepositories(
  onProgress?: (status: RestorationStatus) => void
): Promise<RestorationStatus> {
  const status: RestorationStatus = {
    isRestoring: true,
    total: 0,
    completed: 0,
    failed: 0,
    errors: []
  };
  
  try {
    // Get repos from DB
    const dbRepos = await getUserRepositories();
    
    // Filter to active repos that need restoration
    const activeRepos = dbRepos.filter(r => r.isActive !== false);
    status.total = activeRepos.length;
    
    onProgress?.(status);
    
    // Check each repo and restore if needed
    for (const repo of activeRepos) {
      status.currentRepo = repo.name;
      onProgress?.(status);
      
      const needsRestore = await checkRepoNeedsRestore(repo);
      
      if (needsRestore && repo.source === 'github' && repo.owner && repo.repo) {
        const result = await restoreRepository(repo);
        
        if (result.success) {
          status.completed++;
        } else {
          status.failed++;
          if (result.error) {
            status.errors.push(result.error);
          }
        }
      } else {
        // Repo exists or can't be restored (not GitHub source)
        status.completed++;
      }
      
      onProgress?.(status);
    }
    
    status.isRestoring = false;
    status.currentRepo = undefined;
    
    // Save restoration status
    localStorage.setItem(RESTORATION_STATUS_KEY, JSON.stringify({
      lastRestored: new Date().toISOString(),
      total: status.total,
      completed: status.completed,
      failed: status.failed
    }));
    
    return status;
  } catch (error) {
    status.isRestoring = false;
    status.errors.push(error instanceof Error ? error.message : 'Unknown error');
    return status;
  }
}

/**
 * Get last restoration status
 */
export function getLastRestorationStatus(): {
  lastRestored?: string;
  total: number;
  completed: number;
  failed: number;
} | null {
  try {
    const data = localStorage.getItem(RESTORATION_STATUS_KEY);
    return data ? JSON.parse(data) : null;
  } catch {
    return null;
  }
}

/**
 * Full restoration flow - called on login
 * 1. Sync temp repos to DB
 * 2. Restore missing repos from DB
 */
export async function runFullRestorationFlow(
  onProgress?: (phase: string, status: RestorationStatus | null) => void
): Promise<{
  syncResult: { success: boolean; added: number; updated: number; failed: number };
  restoreStatus: RestorationStatus;
}> {
  // Phase 1: Sync temp repos to DB
  onProgress?.('syncing', null);
  const syncResult = await syncTempReposToDB();
  
  // Phase 2: Restore missing repos
  onProgress?.('restoring', { isRestoring: true, total: 0, completed: 0, failed: 0, errors: [] });
  const restoreStatus = await restoreAllRepositories((status) => {
    onProgress?.('restoring', status);
  });
  
  return { syncResult, restoreStatus };
}
