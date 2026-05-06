import * as fs from 'fs/promises';
import * as path from 'path';
import { logger } from '../config/logger';

const CACHE_DIR = path.join(process.cwd(), '.cache', 'validations');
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
    try {
      await ensureCacheDir(shard);
      const entry: CacheEntry = {
        v: CACHE_VERSION,
        cachedAt: Date.now(),
        ttlMs: ttlSeconds * 1000,
        data
      };
      await fs.writeFile(filePath, JSON.stringify(entry), 'utf8');
    } catch (err: any) {
      logger.warn('DiskCache write failed', { key, error: err?.message });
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
