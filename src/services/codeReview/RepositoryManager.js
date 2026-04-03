/**
 * Repository Manager for Villa Code Review
 *
 * Handles GitHub repository cloning and zip file extraction
 * for web-based code review.
 */
import * as fs from 'fs/promises';
import * as path from 'path';
import { exec } from 'child_process';
import { promisify } from 'util';
import * as crypto from 'crypto';
import { Logger } from '../../shared/services/Logger';
const execAsync = promisify(exec);
export class RepositoryManager {
    reposDir;
    repositories;
    constructor(baseDir) {
        this.reposDir = baseDir || path.join(process.cwd(), '.villa-repos');
        this.repositories = new Map();
    }
    /**
     * Clone a GitHub repository
     */
    async cloneGitHubRepo(repoInfo) {
        const { owner, repo, branch = 'main', token } = repoInfo;
        const repoId = `${owner}_${repo}_${Date.now()}`;
        const localPath = path.join(this.reposDir, repoId);
        Logger.info(`[RepositoryManager] Starting GitHub clone: ${owner}/${repo} (branch: ${branch})`);
        Logger.info(`[RepositoryManager] Repo ID: ${repoId}`);
        Logger.info(`[RepositoryManager] Local path: ${localPath}`);
        const repository = {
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
            // Build clone URL
            let cloneUrl = `https://github.com/${owner}/${repo}.git`;
            if (token) {
                cloneUrl = `https://${token}@github.com/${owner}/${repo}.git`;
                Logger.info('[RepositoryManager] Using authenticated clone URL');
            }
            // Clone repository
            Logger.info(`[RepositoryManager] Executing git clone...`);
            Logger.info(`[RepositoryManager] Command: git clone --depth 1 --branch ${branch} [URL_HIDDEN] "${localPath}"`);
            const { stderr } = await execAsync(`git clone --depth 1 --branch ${branch} "${cloneUrl}" "${localPath}"`, { timeout: 120000 });
            if (stderr && !stderr.includes('Cloning into')) {
                Logger.warn('[RepositoryManager] Git stderr:', stderr);
            }
            repository.status = 'ready';
            Logger.info(`[RepositoryManager] ✓ Repository cloned successfully: ${repoId}`);
            Logger.info(`[RepositoryManager] Status changed: cloning → ready`);
            return repository;
        }
        catch (error) {
            repository.status = 'error';
            repository.error = error instanceof Error ? error.message : 'Unknown error';
            Logger.error(`[RepositoryManager] ✗ Failed to clone repository: ${repoId}`, error);
            throw error;
        }
    }
    /**
     * Extract uploaded zip file
     */
    async extractZipFile(zipBuffer, originalName) {
        const repoId = `zip_${crypto.randomBytes(8).toString('hex')}_${Date.now()}`;
        const localPath = path.join(this.reposDir, repoId);
        Logger.info(`[RepositoryManager] Starting zip extraction: ${originalName}`);
        Logger.info(`[RepositoryManager] Repo ID: ${repoId}`);
        Logger.info(`[RepositoryManager] Buffer size: ${zipBuffer.length} bytes`);
        const repository = {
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
                await execAsync(`powershell -command "Expand-Archive -Path '${zipPath}' -DestinationPath '${localPath}' -Force"`, { timeout: 60000 });
            }
            else {
                Logger.info('[RepositoryManager] Using unzip command...');
                await fs.mkdir(localPath, { recursive: true });
                await execAsync(`unzip -q "${zipPath}" -d "${localPath}"`, { timeout: 60000 });
            }
            Logger.info('[RepositoryManager] ✓ Extraction complete');
            // Clean up zip file
            Logger.info('[RepositoryManager] Cleaning up zip file...');
            await fs.unlink(zipPath);
            Logger.info('[RepositoryManager] ✓ Zip file removed');
            repository.status = 'ready';
            Logger.info(`[RepositoryManager] ✓ Zip extracted successfully: ${repoId}`);
            Logger.info('[RepositoryManager] Status changed: cloning → ready');
            return repository;
        }
        catch (error) {
            repository.status = 'error';
            repository.error = error instanceof Error ? error.message : 'Unknown error';
            Logger.error(`[RepositoryManager] ✗ Failed to extract zip: ${repoId}`, error);
            throw error;
        }
    }
    /**
     * Get repository by ID
     */
    getRepository(repoId) {
        Logger.info(`[RepositoryManager] Getting repository: ${repoId}`);
        const repo = this.repositories.get(repoId);
        if (repo) {
            Logger.info(`[RepositoryManager] ✓ Found repository: ${repo.name} (${repo.status})`);
        }
        else {
            Logger.warn(`[RepositoryManager] ✗ Repository not found: ${repoId}`);
        }
        return repo;
    }
    /**
     * List all repositories
     */
    listRepositories() {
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
    async deleteRepository(repoId) {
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
            Logger.info(`[RepositoryManager] ✓ Repository deleted: ${repoId}`);
            return true;
        }
        catch (error) {
            Logger.error(`[RepositoryManager] ✗ Failed to delete repository: ${repoId}`, error);
            return false;
        }
    }
    /**
     * Scan repository for code files
     */
    async scanRepository(repoId) {
        Logger.info(`[RepositoryManager] Scanning repository: ${repoId}`);
        const repo = this.repositories.get(repoId);
        if (!repo || repo.status !== 'ready') {
            Logger.error(`[RepositoryManager] ✗ Repository not ready: ${repoId} (status: ${repo?.status || 'not found'})`);
            throw new Error(`Repository not ready: ${repoId}`);
        }
        const files = [];
        const codeExtensions = new Set([
            '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs',
            '.py', '.java', '.go', '.rs', '.cpp', '.c',
            '.cs', '.php', '.rb', '.swift', '.kt'
        ]);
        Logger.info(`[RepositoryManager] Looking for extensions: ${Array.from(codeExtensions).join(', ')}`);
        async function walk(dir, repoPath, logger) {
            const entries = await fs.readdir(dir, { withFileTypes: true });
            for (const entry of entries) {
                const fullPath = path.join(dir, entry.name);
                const relPath = path.relative(repoPath, fullPath);
                // Skip hidden, node_modules, etc.
                if (entry.name.startsWith('.'))
                    continue;
                if (entry.name === 'node_modules') {
                    logger.info(`[RepositoryManager] Skipping node_modules: ${relPath}`);
                    continue;
                }
                if (entry.name === 'dist')
                    continue;
                if (entry.name === 'build')
                    continue;
                if (entry.isDirectory()) {
                    await walk(fullPath, repoPath, logger);
                }
                else if (entry.isFile()) {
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
    async getFileContent(repoId, filePath) {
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
    async writeFileContent(repoId, filePath, content) {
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
    async cleanupOldRepositories(maxAgeDays = 7) {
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
                if (success)
                    deleted++;
            }
            else {
                Logger.info(`[RepositoryManager] Keeping repo: ${repoId} (${ageDays} days old)`);
            }
        }
        Logger.info(`[RepositoryManager] ✓ Cleaned up ${deleted} old repositories`);
        return deleted;
    }
    /**
     * Get repository stats
     */
    async getRepositoryStats(repoId) {
        const files = await this.scanRepository(repoId);
        const languages = {};
        let totalLines = 0;
        for (const file of files) {
            const ext = path.extname(file).toLowerCase();
            languages[ext] = (languages[ext] || 0) + 1;
            try {
                const content = await this.getFileContent(repoId, file);
                totalLines += content.split('\n').length;
            }
            catch {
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
//# sourceMappingURL=RepositoryManager.js.map