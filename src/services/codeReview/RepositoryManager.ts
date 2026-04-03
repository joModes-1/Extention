/**
 * Repository Manager for Villa Code Review
 * 
 * Handles GitHub repository downloading and zip file extraction
 * for web-based code review.
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import { exec } from 'child_process';
import { promisify } from 'util';
import * as crypto from 'crypto';
import { Logger } from '../../shared/services/Logger';

const execAsync = promisify(exec);

const REPO_METADATA_FILE = 'repositories.json';

export interface GitHubRepoInfo {
  owner: string;
  repo: string;
  branch?: string;
  token?: string;
}

export interface Repository {
  id: string;
  name: string;
  source: 'github' | 'zip';
  githubUrl?: string;
  localPath: string;
  createdAt: Date;
  status: 'cloning' | 'ready' | 'error';
  error?: string;
}

export class RepositoryManager {
  private reposDir: string;
  private repositories: Map<string, Repository>;
  private metadataPath: string;

  constructor(baseDir?: string) {
    this.reposDir = baseDir || path.join(process.cwd(), '.villa-repos');
    this.metadataPath = path.join(this.reposDir, REPO_METADATA_FILE);
    this.repositories = new Map();
    // Load existing repositories
    this.loadRepositories().catch(err => {
      Logger.warn('[RepositoryManager] Failed to load existing repos:', err);
    });
  }

  /**
   * Move directory contents recursively preserving structure
   */
  private async moveDirectoryContents(srcDir: string, destDir: string): Promise<void> {
    const entries = await fs.readdir(srcDir, { withFileTypes: true });
    
    for (const entry of entries) {
      const srcPath = path.join(srcDir, entry.name);
      const destPath = path.join(destDir, entry.name);
      
      if (entry.isDirectory()) {
        // Create destination directory and recurse
        await fs.mkdir(destPath, { recursive: true });
        await this.moveDirectoryContents(srcPath, destPath);
        await fs.rmdir(srcPath);
      } else {
        // Move file
        await fs.rename(srcPath, destPath);
      }
    }
  }

  /**
   * Load repositories from disk
   */
  private async loadRepositories(): Promise<void> {
    try {
      const data = await fs.readFile(this.metadataPath, 'utf-8');
      const repos = JSON.parse(data) as Repository[];
      for (const repo of repos) {
        repo.createdAt = new Date(repo.createdAt);
        this.repositories.set(repo.id, repo);
      }
      Logger.info(`[RepositoryManager] Loaded ${repos.length} repositories from disk`);
    } catch {
      // File doesn't exist yet, that's ok
      Logger.info('[RepositoryManager] No existing repositories found');
    }
  }

  /**
   * Save repositories to disk
   */
  private async persistRepositories(): Promise<void> {
    try {
      await fs.mkdir(this.reposDir, { recursive: true });
      const repos = Array.from(this.repositories.values());
      await fs.writeFile(this.metadataPath, JSON.stringify(repos, null, 2));
    } catch (err) {
      Logger.error('[RepositoryManager] Failed to persist repositories:', err);
    }
  }

  /**
   * Download a GitHub repository as zip and extract it
   * Uses HTTP download instead of git clone for reliability
   */
  async cloneGitHubRepo(repoInfo: GitHubRepoInfo): Promise<Repository> {
    const { owner, repo, branch = 'main', token } = repoInfo;
    const repoId = `${owner}_${repo}_${Date.now()}`;
    const localPath = path.join(this.reposDir, repoId);

    Logger.info(`[RepositoryManager] Starting GitHub download: ${owner}/${repo} (branch: ${branch})`);
    Logger.info(`[RepositoryManager] Repo ID: ${repoId}`);
    Logger.info(`[RepositoryManager] Local path: ${localPath}`);

    const repository: Repository = {
      id: repoId,
      name: `${owner}/${repo}`,
      source: 'github',
      githubUrl: `https://github.com/${owner}/${repo}`,
      localPath,
      createdAt: new Date(),
      status: 'cloning',
    };

    this.repositories.set(repoId, repository);
    Logger.info(`[RepositoryManager] Repository registered with status: cloning`);

    try {
      // Ensure repos directory exists
      Logger.info(`[RepositoryManager] Creating repos directory: ${this.reposDir}`);
      await fs.mkdir(this.reposDir, { recursive: true });
      Logger.info('[RepositoryManager] ✓ Directory ready');

      // Download zip from GitHub
      const zipUrl = `https://github.com/${owner}/${repo}/archive/refs/heads/${branch}.zip`;
      Logger.info(`[RepositoryManager] Downloading from: ${zipUrl}`);
      
      const headers: Record<string, string> = {
        'User-Agent': 'Villa-Code-Review/1.0'
      };
      
      if (token) {
        Logger.info('[RepositoryManager] Using authenticated download');
        headers['Authorization'] = `token ${token}`;
      }

      const response = await fetch(zipUrl, { headers });
      
      if (!response.ok) {
        if (response.status === 404) {
          throw new Error(`Repository not found: ${owner}/${repo} (branch: ${branch}). Check the URL and branch name.`);
        }
        throw new Error(`Failed to download: HTTP ${response.status} - ${response.statusText}`);
      }

      const zipBuffer = Buffer.from(await response.arrayBuffer());
      Logger.info(`[RepositoryManager] ✓ Downloaded ${zipBuffer.length} bytes`);

      // Save zip file temporarily
      const zipPath = path.join(this.reposDir, `${repoId}.zip`);
      Logger.info(`[RepositoryManager] Saving zip to: ${zipPath}`);
      await fs.writeFile(zipPath, zipBuffer);
      Logger.info('[RepositoryManager] ✓ Zip saved');

      // Extract zip
      Logger.info(`[RepositoryManager] Extracting zip to: ${localPath}`);
      Logger.info(`[RepositoryManager] Platform: ${process.platform}`);
      
      // Use unzip command (Unix) or PowerShell (Windows)
      if (process.platform === 'win32') {
        Logger.info('[RepositoryManager] Using PowerShell Expand-Archive...');
        await execAsync(
          `powershell -command "Expand-Archive -Path '${zipPath}' -DestinationPath '${localPath}' -Force"`,
          { timeout: 60000 }
        );
      } else {
        Logger.info('[RepositoryManager] Using unzip command...');
        await fs.mkdir(localPath, { recursive: true });
        await execAsync(
          `unzip -q "${zipPath}" -d "${localPath}"`,
          { timeout: 60000 }
        );
      }
      Logger.info('[RepositoryManager] ✓ Extraction complete');

      // Clean up zip file
      Logger.info('[RepositoryManager] Cleaning up zip file...');
      await fs.unlink(zipPath);
      Logger.info('[RepositoryManager] ✓ Zip file removed');

      // GitHub zip extracts to a subfolder like "repo-branch/"
      // Move all files from subfolder to root preserving structure
      const extractedItems = await fs.readdir(localPath);
      if (extractedItems.length === 1) {
        const subDir = path.join(localPath, extractedItems[0]);
        const stat = await fs.stat(subDir);
        if (stat.isDirectory()) {
          Logger.info(`[RepositoryManager] Moving files from subfolder: ${extractedItems[0]}`);
          await this.moveDirectoryContents(subDir, localPath);
          await fs.rmdir(subDir);
          Logger.info('[RepositoryManager] ✓ Files moved to root');
        }
      }

      repository.status = 'ready';
      Logger.info(`[RepositoryManager] ✓ Repository downloaded successfully: ${repoId}`);
      Logger.info('[RepositoryManager] Status changed: cloning → ready');
      
      // Persist to disk
      await this.persistRepositories();

      return repository;
    } catch (error) {
      repository.status = 'error';
      repository.error = error instanceof Error ? error.message : 'Unknown error';
      Logger.error(`[RepositoryManager] ✗ Failed to download repository: ${repoId}`, error);
      throw error;
    }
  }

  /**
   * Extract uploaded zip file
   */
  async extractZipFile(zipBuffer: Buffer, originalName: string): Promise<Repository> {
    const repoId = `zip_${crypto.randomBytes(8).toString('hex')}_${Date.now()}`;
    const localPath = path.join(this.reposDir, repoId);

    Logger.info(`[RepositoryManager] Starting zip extraction: ${originalName}`);
    Logger.info(`[RepositoryManager] Repo ID: ${repoId}`);
    Logger.info(`[RepositoryManager] Buffer size: ${zipBuffer.length} bytes`);

    const repository: Repository = {
      id: repoId,
      name: originalName.replace('.zip', ''),
      source: 'zip',
      localPath,
      createdAt: new Date(),
      status: 'cloning',
    };

    this.repositories.set(repoId, repository);
    Logger.info('[RepositoryManager] Repository registered with status: cloning');

    try {
      // Ensure repos directory exists
      Logger.info(`[RepositoryManager] Creating repos directory: ${this.reposDir}`);
      await fs.mkdir(this.reposDir, { recursive: true });

      // Save zip file temporarily
      const zipPath = path.join(this.reposDir, `${repoId}.zip`);
      Logger.info(`[RepositoryManager] Saving zip to: ${zipPath}`);
      await fs.writeFile(zipPath, zipBuffer);
      Logger.info('[RepositoryManager] ✓ Zip saved');

      // Extract zip
      Logger.info(`[RepositoryManager] Extracting zip to: ${localPath}`);
      Logger.info(`[RepositoryManager] Platform: ${process.platform}`);
      
      // Use unzip command (Unix) or PowerShell (Windows)
      if (process.platform === 'win32') {
        Logger.info('[RepositoryManager] Using PowerShell Expand-Archive...');
        await execAsync(
          `powershell -command "Expand-Archive -Path '${zipPath}' -DestinationPath '${localPath}' -Force"`,
          { timeout: 60000 }
        );
      } else {
        Logger.info('[RepositoryManager] Using unzip command...');
        await fs.mkdir(localPath, { recursive: true });
        await execAsync(
          `unzip -q "${zipPath}" -d "${localPath}"`,
          { timeout: 60000 }
        );
      }
      Logger.info('[RepositoryManager] ✓ Extraction complete');

      // Clean up zip file
      Logger.info('[RepositoryManager] Cleaning up zip file...');
      await fs.unlink(zipPath);
      Logger.info('[RepositoryManager] ✓ Zip file removed');

      repository.status = 'ready';
      Logger.info(`[RepositoryManager] ✓ Zip extracted successfully: ${repoId}`);
      Logger.info('[RepositoryManager] Status changed: cloning → ready');
      
      // Persist to disk
      await this.persistRepositories();

      return repository;
    } catch (error) {
      repository.status = 'error';
      repository.error = error instanceof Error ? error.message : 'Unknown error';
      Logger.error(`[RepositoryManager] ✗ Failed to extract zip: ${repoId}`, error);
      throw error;
    }
  }

  /**
   * Get repository by ID
   */
  getRepository(repoId: string): Repository | undefined {
    Logger.info(`[RepositoryManager] Getting repository: ${repoId}`);
    const repo = this.repositories.get(repoId);
    if (repo) {
      Logger.info(`[RepositoryManager] ✓ Found repository: ${repo.name} (${repo.status})`);
    } else {
      Logger.warn(`[RepositoryManager] ✗ Repository not found: ${repoId}`);
    }
    return repo;
  }

  /**
   * List all repositories
   */
  listRepositories(): Repository[] {
    const repos = Array.from(this.repositories.values());
    Logger.info(`[RepositoryManager] Listing ${repos.length} repositories`);
    repos.forEach(r => {
      Logger.info(`[RepositoryManager]   - ${r.id}: ${r.name} (${r.status})`);
    });
    return repos;
  }

  /**
   * Delete repository
   */
  async deleteRepository(repoId: string): Promise<boolean> {
    Logger.info(`[RepositoryManager] Deleting repository: ${repoId}`);
    const repo = this.repositories.get(repoId);
    if (!repo) {
      Logger.warn(`[RepositoryManager] ✗ Repository not found: ${repoId}`);
      return false;
    }

    try {
      // Delete local files
      Logger.info(`[RepositoryManager] Removing local files: ${repo.localPath}`);
      await fs.rm(repo.localPath, { recursive: true, force: true });
      Logger.info('[RepositoryManager] ✓ Local files removed');
      
      // Remove from map
      this.repositories.delete(repoId);
      
      // Persist to disk
      await this.persistRepositories();
      
      Logger.info(`[RepositoryManager] ✓ Repository deleted: ${repoId}`);
      return true;
    } catch (error) {
      Logger.error(`[RepositoryManager] ✗ Failed to delete repository: ${repoId}`, error);
      return false;
    }
  }

  /**
   * Scan repository for code files
   */
  async scanRepository(repoId: string): Promise<string[]> {
    Logger.info(`[RepositoryManager] Scanning repository: ${repoId}`);
    const repo = this.repositories.get(repoId);
    if (!repo || repo.status !== 'ready') {
      Logger.error(`[RepositoryManager] ✗ Repository not ready: ${repoId} (status: ${repo?.status || 'not found'})`);
      throw new Error(`Repository not ready: ${repoId}`);
    }

    const files: string[] = [];
    const codeExtensions = new Set([
      '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs',
      '.py', '.java', '.go', '.rs', '.cpp', '.c',
      '.cs', '.php', '.rb', '.swift', '.kt'
    ]);
    
    Logger.info(`[RepositoryManager] Looking for extensions: ${Array.from(codeExtensions).join(', ')}`);

    async function walk(dir: string, repoPath: string, logger: typeof Logger) {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        const relPath = path.relative(repoPath, fullPath);

        // Skip hidden, node_modules, etc.
        if (entry.name.startsWith('.')) continue;
        if (entry.name === 'node_modules') {
          logger.info(`[RepositoryManager] Skipping node_modules: ${relPath}`);
          continue;
        }
        if (entry.name === 'dist') continue;
        if (entry.name === 'build') continue;

        if (entry.isDirectory()) {
          await walk(fullPath, repoPath, logger);
        } else if (entry.isFile()) {
          const ext = path.extname(entry.name).toLowerCase();
          if (codeExtensions.has(ext)) {
            files.push(relPath);
          }
        }
      }
    }

    await walk(repo.localPath, repo.localPath, Logger);
    Logger.info(`[RepositoryManager] ✓ Scan complete: ${files.length} files found`);
    return files;
  }

  /**
   * Get file content from repository
   */
  async getFileContent(repoId: string, filePath: string): Promise<string> {
    Logger.info(`[RepositoryManager] Reading file: ${filePath} from ${repoId}`);
    const repo = this.repositories.get(repoId);
    if (!repo || repo.status !== 'ready') {
      Logger.error(`[RepositoryManager] ✗ Repository not ready: ${repoId}`);
      throw new Error(`Repository not ready: ${repoId}`);
    }

    const fullPath = path.join(repo.localPath, filePath);
    
    // Security check - ensure file is within repo
    if (!fullPath.startsWith(repo.localPath)) {
      Logger.error(`[RepositoryManager] ✗ Invalid file path (security): ${filePath}`);
      throw new Error('Invalid file path');
    }

    const content = await fs.readFile(fullPath, 'utf-8');
    Logger.info(`[RepositoryManager] ✓ Read ${content.length} chars from ${filePath}`);
    return content;
  }

  /**
   * Write file content to repository
   */
  async writeFileContent(repoId: string, filePath: string, content: string): Promise<void> {
    Logger.info(`[RepositoryManager] Writing file: ${filePath} to ${repoId}`);
    Logger.info(`[RepositoryManager] Content size: ${content.length} chars`);
    
    const repo = this.repositories.get(repoId);
    if (!repo || repo.status !== 'ready') {
      Logger.error(`[RepositoryManager] ✗ Repository not ready: ${repoId}`);
      throw new Error(`Repository not ready: ${repoId}`);
    }

    const fullPath = path.join(repo.localPath, filePath);
    
    // Security check - ensure file is within repo
    if (!fullPath.startsWith(repo.localPath)) {
      Logger.error(`[RepositoryManager] ✗ Invalid file path (security): ${filePath}`);
      throw new Error('Invalid file path');
    }

    // Ensure directory exists
    const dir = path.dirname(fullPath);
    Logger.info(`[RepositoryManager] Ensuring directory exists: ${dir}`);
    await fs.mkdir(dir, { recursive: true });
    
    await fs.writeFile(fullPath, content, 'utf-8');
    Logger.info(`[RepositoryManager] ✓ File written: ${filePath}`);
  }

  /**
   * Clean up old repositories (older than 7 days)
   */
  async cleanupOldRepositories(maxAgeDays = 7): Promise<number> {
    Logger.info(`[RepositoryManager] Cleaning up repositories older than ${maxAgeDays} days`);
    const maxAge = maxAgeDays * 24 * 60 * 60 * 1000;
    const now = Date.now();
    let deleted = 0;

    for (const [repoId, repo] of this.repositories.entries()) {
      const age = now - repo.createdAt.getTime();
      const ageDays = Math.floor(age / (24 * 60 * 60 * 1000));
      
      if (age > maxAge) {
        Logger.info(`[RepositoryManager] Deleting old repo: ${repoId} (${ageDays} days old)`);
        const success = await this.deleteRepository(repoId);
        if (success) deleted++;
      } else {
        Logger.info(`[RepositoryManager] Keeping repo: ${repoId} (${ageDays} days old)`);
      }
    }

    Logger.info(`[RepositoryManager] ✓ Cleaned up ${deleted} old repositories`);
    return deleted;
  }

  /**
   * Get repository stats
   */
  async getRepositoryStats(repoId: string): Promise<{
    totalFiles: number;
    totalLines: number;
    languages: Record<string, number>;
  }> {
    const files = await this.scanRepository(repoId);
    const languages: Record<string, number> = {};
    let totalLines = 0;

    for (const file of files) {
      const ext = path.extname(file).toLowerCase();
      languages[ext] = (languages[ext] || 0) + 1;

      try {
        const content = await this.getFileContent(repoId, file);
        totalLines += content.split('\n').length;
      } catch {
        // Ignore unreadable files
      }
    }

    return {
      totalFiles: files.length,
      totalLines,
      languages,
    };
  }
}

export default RepositoryManager;
