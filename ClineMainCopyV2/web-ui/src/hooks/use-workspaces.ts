import { useState, useCallback, useEffect } from 'react';
import { apiClient } from '@/lib/api-client';
import type { Workspace, ExecutionResult } from '@/lib/api-client';

interface UseWorkspacesReturn {
  workspaces: Workspace[];
  isLoading: boolean;
  error: Error | null;
  refetch: () => Promise<void>;
  createWorkspace: (repoId: string, language?: string) => Promise<Workspace>;
  startWorkspace: (workspaceId: string) => Promise<void>;
  stopWorkspace: (workspaceId: string) => Promise<void>;
  deleteWorkspace: (workspaceId: string) => Promise<void>;
  executeCode: (workspaceId: string, code: string, language: string) => Promise<ExecutionResult>;
}

export function useWorkspaces(): UseWorkspacesReturn {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const refetch = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const response = await apiClient.listWorkspaces();
      setWorkspaces(response.data?.workspaces || []);
    } catch (err) {
      setError(err instanceof Error ? err : new Error('Failed to fetch workspaces'));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    refetch();
  }, [refetch]);

  const createWorkspace = useCallback(async (repoId: string, language?: string): Promise<Workspace> => {
    const response = await apiClient.createWorkspaceFromRepo({
      repoId,
      language,
      autoStart: true,
    });
    await refetch();
    return response.data!;
  }, [refetch]);

  const startWorkspace = useCallback(async (workspaceId: string) => {
    await apiClient.startWorkspace(workspaceId);
    await refetch();
  }, [refetch]);

  const stopWorkspace = useCallback(async (workspaceId: string) => {
    await apiClient.stopWorkspace(workspaceId);
    await refetch();
  }, [refetch]);

  const deleteWorkspace = useCallback(async (workspaceId: string) => {
    await apiClient.deleteWorkspace(workspaceId);
    await refetch();
  }, [refetch]);

  const executeCode = useCallback(async (workspaceId: string, code: string, language: string): Promise<ExecutionResult> => {
    const response = await apiClient.executeCode(workspaceId, { code, language });
    return response.data!;
  }, []);

  return {
    workspaces,
    isLoading,
    error,
    refetch,
    createWorkspace,
    startWorkspace,
    stopWorkspace,
    deleteWorkspace,
    executeCode,
  };
}
