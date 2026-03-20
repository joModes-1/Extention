/**
 * REST API Routes for Villa Code Review
 * 
 * Provides endpoints for:
 * - Repository management (GitHub clone, zip upload)
 * - Code review requests
 * - Repository scanning
 * - File operations
 */

import { Router } from 'express';
import { RepositoryManager, GitHubRepoInfo } from '../services/codeReview/RepositoryManager';
import { VillaCodeReviewService } from '../services/codeReview/VillaCodeReviewService';
import { Controller } from './index';
import { Logger } from '../../shared/services/Logger';

// Extend Express Request to include controller
interface CodeReviewRequest extends Express.Request {
  controller?: Controller;
}

export function createCodeReviewRouter(controller: Controller): Router {
  const router = Router();
  const repoManager = new RepositoryManager();
  const codeReviewService = new VillaCodeReviewService(controller, controller.stateManager);

  // ============================================
  // Repository Management
  // ============================================

  /**
   * POST /api/repos/github/clone
   * Clone a GitHub repository
   */
  router.post('/repos/github/clone', async (req: any, res) => {
    Logger.info('[API] POST /api/repos/github/clone - GitHub clone request received');
    
    try {
      const { owner, repo, branch = 'main', token } = req.body as GitHubRepoInfo;
      Logger.info(`[API] Clone params - owner: ${owner}, repo: ${repo}, branch: ${branch}`);
      Logger.info(`[API] Token provided: ${token ? 'Yes (hidden)' : 'No'}`);

      if (!owner || !repo) {
        Logger.warn('[API] ✗ Missing required fields: owner or repo');
        return res.status(400).json({
          success: false,
          error: 'Missing required fields: owner, repo'
        });
      }

      Logger.info(`[API] Starting GitHub clone: ${owner}/${repo}`);
      
      const repository = await repoManager.cloneGitHubRepo({
        owner,
        repo,
        branch,
        token
      });

      Logger.info(`[API] ✓ Clone successful: ${repository.id}`);
      res.json({
        success: true,
        data: {
          repoId: repository.id,
          name: repository.name,
          status: repository.status,
          githubUrl: repository.githubUrl,
          createdAt: repository.createdAt
        }
      });
    } catch (error) {
      Logger.error('[API] ✗ GitHub clone failed:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Clone failed'
      });
    }
  });

  /**
   * POST /api/repos/zip/upload
   * Upload and extract a zip file
   */
  router.post('/repos/zip/upload', async (req: any, res) => {
    Logger.info('[API] POST /api/repos/zip/upload - Zip upload request received');
    
    try {
      if (!req.files || !req.files.zip) {
        Logger.warn('[API] ✗ No zip file uploaded');
        return res.status(400).json({
          success: false,
          error: 'No zip file uploaded'
        });
      }

      const zipFile = req.files.zip;
      Logger.info(`[API] Zip file: ${zipFile.name}, Size: ${zipFile.size} bytes`);
      
      const buffer = Buffer.isBuffer(zipFile.data) ? zipFile.data : Buffer.from(zipFile.data);
      Logger.info(`[API] Buffer prepared: ${buffer.length} bytes`);
      
      Logger.info(`[API] Starting zip extraction: ${zipFile.name}`);
      const repository = await repoManager.extractZipFile(buffer, zipFile.name);

      Logger.info(`[API] ✓ Zip extraction successful: ${repository.id}`);
      res.json({
        success: true,
        data: {
          repoId: repository.id,
          name: repository.name,
          status: repository.status,
          createdAt: repository.createdAt
        }
      });
    } catch (error) {
      Logger.error('[API] ✗ Zip upload failed:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Upload failed'
      });
    }
  });

  /**
   * GET /api/repos
   * List all repositories
   */
  router.get('/repos', (req: any, res) => {
    Logger.info('[API] GET /api/repos - List repositories request');
    
    const repos = repoManager.listRepositories().map(repo => ({
      id: repo.id,
      name: repo.name,
      source: repo.source,
      status: repo.status,
      githubUrl: repo.githubUrl,
      createdAt: repo.createdAt,
      error: repo.error
    }));

    Logger.info(`[API] ✓ Returning ${repos.length} repositories`);
    res.json({
      success: true,
      data: { repositories: repos }
    });
  });

  /**
   * GET /api/repos/:repoId
   * Get repository details
   */
  router.get('/repos/:repoId', async (req: any, res) => {
    try {
      const { repoId } = req.params;
      const repo = repoManager.getRepository(repoId);

      if (!repo) {
        return res.status(404).json({
          success: false,
          error: 'Repository not found'
        });
      }

      // Get stats if ready
      let stats = null;
      if (repo.status === 'ready') {
        try {
          stats = await repoManager.getRepositoryStats(repoId);
        } catch (e) {
          Logger.warn('Failed to get stats:', e);
        }
      }

      res.json({
        success: true,
        data: {
          ...repo,
          stats
        }
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Failed to get repository'
      });
    }
  });

  /**
   * DELETE /api/repos/:repoId
   * Delete a repository
   */
  router.delete('/repos/:repoId', async (req: any, res) => {
    try {
      const { repoId } = req.params;
      const success = await repoManager.deleteRepository(repoId);

      if (!success) {
        return res.status(404).json({
          success: false,
          error: 'Repository not found'
        });
      }

      res.json({
        success: true,
        message: 'Repository deleted'
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Delete failed'
      });
    }
  });

  // ============================================
  // Code Review
  // ============================================

  /**
   * POST /api/repos/:repoId/scan
   * Scan entire repository for issues
   */
  router.post('/repos/:repoId/scan', async (req: any, res) => {
    try {
      const { repoId } = req.params;
      const { maxFiles = 50, maxFileSize = 250000 } = req.body;

      const repo = repoManager.getRepository(repoId);
      if (!repo || repo.status !== 'ready') {
        return res.status(400).json({
          success: false,
          error: 'Repository not ready'
        });
      }

      Logger.info(`Starting repository scan: ${repoId}`);

      const result = await codeReviewService.scanRepository({
        repoPath: repo.localPath,
        maxFiles,
        maxFileSize,
      });

      res.json({
        success: true,
        data: result
      });
    } catch (error) {
      Logger.error('Repository scan failed:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Scan failed'
      });
    }
  });

  /**
   * POST /api/repos/:repoId/review
   * Review a specific file in the repository
   */
  router.post('/repos/:repoId/review', async (req: any, res) => {
    try {
      const { repoId } = req.params;
      const { filePath, preferences, skipCache } = req.body;

      if (!filePath) {
        return res.status(400).json({
          success: false,
          error: 'Missing filePath'
        });
      }

      const repo = repoManager.getRepository(repoId);
      if (!repo || repo.status !== 'ready') {
        return res.status(400).json({
          success: false,
          error: 'Repository not ready'
        });
      }

      // Read file content
      const content = await repoManager.getFileContent(repoId, filePath);

      Logger.info(`Reviewing file: ${filePath} in ${repoId}`);

      // Review the file
      const result = await codeReviewService.reviewFile({
        content,
        fileName: filePath,
        preferences,
        skipCache,
      });

      res.json({
        success: true,
        data: result
      });
    } catch (error) {
      Logger.error('File review failed:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Review failed'
      });
    }
  });

  /**
   * GET /api/repos/:repoId/files
   * List all code files in repository
   */
  router.get('/repos/:repoId/files', async (req: any, res) => {
    try {
      const { repoId } = req.params;
      
      const repo = repoManager.getRepository(repoId);
      if (!repo || repo.status !== 'ready') {
        return res.status(400).json({
          success: false,
          error: 'Repository not ready'
        });
      }

      const files = await repoManager.scanRepository(repoId);

      res.json({
        success: true,
        data: { files }
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Failed to list files'
      });
    }
  });

  /**
   * GET /api/repos/:repoId/files/:filePath
   * Get file content
   */
  router.get('/repos/:repoId/files/*', async (req: any, res) => {
    try {
      const { repoId } = req.params;
      const filePath = req.params[0];

      const repo = repoManager.getRepository(repoId);
      if (!repo || repo.status !== 'ready') {
        return res.status(400).json({
          success: false,
          error: 'Repository not ready'
        });
      }

      const content = await repoManager.getFileContent(repoId, filePath);

      res.json({
        success: true,
        data: {
          filePath,
          content
        }
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Failed to read file'
      });
    }
  });

  /**
   * POST /api/repos/:repoId/fix
   * Apply AI-suggested fix to a file
   */
  router.post('/repos/:repoId/fix', async (req: any, res) => {
    try {
      const { repoId } = req.params;
      const { filePath, fix } = req.body;

      if (!filePath || !fix) {
        return res.status(400).json({
          success: false,
          error: 'Missing filePath or fix'
        });
      }

      const repo = repoManager.getRepository(repoId);
      if (!repo || repo.status !== 'ready') {
        return res.status(400).json({
          success: false,
          error: 'Repository not ready'
        });
      }

      Logger.info(`Applying fix to: ${filePath} in ${repoId}`);

      const success = await codeReviewService.applyFix(
        path.join(repo.localPath, filePath),
        fix
      );

      if (!success) {
        return res.status(400).json({
          success: false,
          error: 'Failed to apply fix'
        });
      }

      res.json({
        success: true,
        message: 'Fix applied successfully'
      });
    } catch (error) {
      Logger.error('Apply fix failed:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Fix failed'
      });
    }
  });

  /**
   * POST /api/review/direct
   * Direct code review (no repository needed)
   */
  router.post('/review/direct', async (req: any, res) => {
    try {
      const { content, fileName, language, preferences, skipCache } = req.body;

      if (!content || !fileName) {
        return res.status(400).json({
          success: false,
          error: 'Missing content or fileName'
        });
      }

      Logger.info(`Direct review: ${fileName}`);

      const result = await codeReviewService.reviewFile({
        content,
        fileName,
        language,
        preferences,
        skipCache,
      });

      res.json({
        success: true,
        data: result
      });
    } catch (error) {
      Logger.error('Direct review failed:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Review failed'
      });
    }
  });

  // ============================================
  // Health & Stats
  // ============================================

  /**
   * GET /api/health
   * Health check endpoint
   */
  router.get('/health', (req: any, res) => {
    res.json({
      success: true,
      status: 'ok',
      timestamp: new Date().toISOString()
    });
  });

  /**
   * GET /api/stats
   * Get service statistics
   */
  router.get('/stats', (req: any, res) => {
    const repos = repoManager.listRepositories();
    
    res.json({
      success: true,
      data: {
        repositories: {
          total: repos.length,
          github: repos.filter(r => r.source === 'github').length,
          zip: repos.filter(r => r.source === 'zip').length,
          ready: repos.filter(r => r.status === 'ready').length
        },
        cache: codeReviewService.getCacheStats?.() || { hits: 0, misses: 0 }
      }
    });
  });

  return router;
}

export default createCodeReviewRouter;
