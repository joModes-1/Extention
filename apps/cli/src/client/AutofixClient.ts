import axios from 'axios';
import { loadConfig } from '../utils/config.js';
import { authManager } from '../auth/AuthManager.js';

/**
 * Client for the backend autofix pipeline (Cline-powered).
 *
 * Flow per issue:
 *   start()  → POST /api/v1/autofix          { workspaceRoot, issue } → { taskId, workspaceId }
 *   status() → GET  /api/v1/autofix/:id/status   poll until didFinishStream
 *   diff()   → GET  /api/v1/autofix/:id/diff     see before/after
 *   accept() → POST /api/v1/autofix/:id/accept   keep changes (clear snapshot)
 *   reject() → POST /api/v1/autofix/:id/reject   restore original file
 *
 * Cline writes the fix directly to the file on disk, so after a successful task
 * the file is already changed; accept just clears the undo snapshot, reject
 * restores the pre-fix content.
 */

export interface AutofixIssueInput {
  id?: string;
  file: string;          // relative path inside the workspace
  line?: number;
  severity?: string;
  type?: string;
  message: string;
  suggestedFix?: { description: string; replacement: string };
}

export interface AutofixStartResult {
  taskId?: string;
  workspaceId?: string;
  alreadyResolved?: boolean;
  message?: string;
}

export interface AutofixStatusResult {
  taskId: string;
  isActive: boolean;
  isStreaming: boolean;
  didEditFile: boolean;
  didFinishStream: boolean;
  consecutiveMistakeCount: number;
  lastMessages: { role: string; text: string; ts?: number }[];
}

export interface AutofixDiffResult {
  filePath: string;
  diff: string;
  hasChanges: boolean;
  beforeLength: number;
  afterLength: number;
  taskRunning: boolean;
  didEditFile: boolean;
}

export class AutofixClient {
  private get apiUrl(): string {
    return loadConfig().apiUrl;
  }

  async start(workspaceRoot: string, issue: AutofixIssueInput): Promise<AutofixStartResult> {
    const headers = await authManager.authHeaders();
    const resp = await axios.post(
      `${this.apiUrl}/api/v1/autofix`,
      { workspaceRoot, issue },
      { headers, timeout: 30000 },
    );
    return resp.data?.data ?? resp.data;
  }

  async status(taskId: string): Promise<AutofixStatusResult> {
    const headers = await authManager.authHeaders();
    const resp = await axios.get(`${this.apiUrl}/api/v1/autofix/${taskId}/status`, {
      headers,
      timeout: 15000,
    });
    return resp.data?.data ?? resp.data;
  }

  async diff(
    taskId: string,
    workspaceId: string,
    file: string,
    workspaceRoot: string,
  ): Promise<AutofixDiffResult> {
    const headers = await authManager.authHeaders();
    const resp = await axios.get(`${this.apiUrl}/api/v1/autofix/${taskId}/diff`, {
      headers,
      timeout: 15000,
      params: { workspaceId, file, workspaceRoot },
    });
    return resp.data?.data ?? resp.data;
  }

  async accept(taskId: string, workspaceId: string, file: string): Promise<void> {
    const headers = await authManager.authHeaders();
    await axios.post(
      `${this.apiUrl}/api/v1/autofix/${taskId}/accept`,
      {},
      { headers, timeout: 15000, params: { workspaceId, file } },
    );
  }

  async reject(
    taskId: string,
    workspaceId: string,
    file: string,
    workspaceRoot: string,
  ): Promise<void> {
    const headers = await authManager.authHeaders();
    await axios.post(
      `${this.apiUrl}/api/v1/autofix/${taskId}/reject`,
      {},
      { headers, timeout: 15000, params: { workspaceId, file, workspaceRoot } },
    );
  }

  /**
   * Start a fix and poll until the task finishes (or times out).
   * Returns the final status plus the taskId/workspaceId for accept/reject.
   */
  async fixAndWait(
    workspaceRoot: string,
    issue: AutofixIssueInput,
    opts: { pollIntervalMs?: number; timeoutMs?: number; onTick?: (s: AutofixStatusResult) => void } = {},
  ): Promise<{
    started: AutofixStartResult;
    final?: AutofixStatusResult;
    timedOut: boolean;
  }> {
    const pollIntervalMs = opts.pollIntervalMs ?? 2000;
    const timeoutMs = opts.timeoutMs ?? 90000;

    const started = await this.start(workspaceRoot, issue);
    if (started.alreadyResolved || !started.taskId) {
      return { started, timedOut: false };
    }

    const deadline = Date.now() + timeoutMs;
    let final: AutofixStatusResult | undefined;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, pollIntervalMs));
      try {
        final = await this.status(started.taskId);
        opts.onTick?.(final);
        // Done when the stream finished and the task is no longer actively streaming.
        if (final.didFinishStream && !final.isStreaming) {
          return { started, final, timedOut: false };
        }
      } catch {
        // transient — keep polling until the deadline
      }
    }
    return { started, final, timedOut: true };
  }
}
