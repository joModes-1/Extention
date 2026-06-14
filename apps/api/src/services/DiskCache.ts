import * as fs from 'fs/promises';
import * as path from 'path';
import { logger } from '../config/logger';

/**
 * Resolve the cache directory once.
 *
 * Anchored to __dirname (the location of this module) and walked up to the
 * repo root, NOT process.cwd(). cwd varies between API (apps/api/) and worker
 * (apps/worker/) when each runs `pnpm dev` separately — using cwd produced
 * TWO disconnected cache directories that never shared entries, so every
 * validation hit the AI again.
 *
 * Layout this resolves to in both source and compiled modes:
 *   src   path: apps/api/src/services/DiskCache.ts  → up 4 → <repo>/
 *   dist  path: apps/api/dist/services/DiskCache.js → up 4 → <repo>/
 * The worker imports the compiled dist version via its symlinked node_modules,
 * so worker and API both land on the same <repo>/.cache/validations folder.
 *
 * For production / multi-host deployments, set DISK_CACHE_DIR to a shared
 * mount (NFS, K8s PVC, etc.) so every API + worker pod sees the same cache.
 */
const CACHE_DIR = process.env.DISK_CACHE_DIR
  ? path.resolve(process.env.DISK_CACHE_DIR)
  : path.resolve(__dirname, '..', '..', '..', '..', '.cache', 'validations');
const CACHE_VERSION = 1;

interface CacheEntry {
  v: number;
  cachedAt: number;
  ttlMs: number;
  data: any;
}

async function ensureCacheDir(shard: string): Promise<void> {
  await fs.mkdir(path.join(CACHE_DIR, shard), { recursive: true });
}

function shardFromKey(key: string): string {
  return key.substring(0, 2);
}

function filePathForKey(key: string): string {
  // ':' is illegal in Windows filenames (parsed as NTFS alternate data stream specifier).
  // Sanitize for the path only; the original key is still used for cache lookups.
  const safeKey = key.replace(/:/g, '_');
  return path.join(CACHE_DIR, shardFromKey(key), `${safeKey}.json`);
}

export const DiskCache = {
  async init(): Promise<void> {
    await fs.mkdir(CACHE_DIR, { recursive: true });
    logger.info(`Disk cache ready at ${CACHE_DIR}`);
  },

  /** Inspect-only helper for diagnostics — useful in tests and ops scripts. */
  getCacheDir(): string {
    return CACHE_DIR;
  },

  async get(key: string): Promise<any | null> {
    const filePath = filePathForKey(key);
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      const entry: CacheEntry = JSON.parse(raw);

      if (entry.v !== CACHE_VERSION) {
        await fs.unlink(filePath).catch(() => {});
        return null;
      }

      if (Date.now() > entry.cachedAt + entry.ttlMs) {
        await fs.unlink(filePath).catch(() => {});
        return null;
      }

      return entry.data;
    } catch {
      return null;
    }
  },

  async set(key: string, data: any, ttlSeconds: number): Promise<void> {
    const shard = shardFromKey(key);
    const filePath = filePathForKey(key);
    // Write atomically: write to a .tmp file then rename into place.
    // A crash during plain writeFile leaves a partial/corrupt JSON file that
    // silently returns null on next read (DI-P1-08).
    const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
    try {
      await ensureCacheDir(shard);
      const entry: CacheEntry = {
        v: CACHE_VERSION,
        cachedAt: Date.now(),
        ttlMs: ttlSeconds * 1000,
        data
      };
      await fs.writeFile(tmpPath, JSON.stringify(entry), 'utf8');
      await fs.rename(tmpPath, filePath);
    } catch (err: any) {
      logger.warn('DiskCache write failed', { key, error: err?.message });
      // Best-effort cleanup of the temp file if rename never ran.
      await fs.unlink(tmpPath).catch(() => {});
    }
  },

  async delete(key: string): Promise<void> {
    await fs.unlink(filePathForKey(key)).catch(() => {});
  },

  async clear(): Promise<void> {
    await fs.rm(CACHE_DIR, { recursive: true, force: true });
    await fs.mkdir(CACHE_DIR, { recursive: true });
  }
};
