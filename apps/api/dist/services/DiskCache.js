"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.DiskCache = void 0;
const fs = __importStar(require("fs/promises"));
const path = __importStar(require("path"));
const logger_1 = require("../config/logger");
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
async function ensureCacheDir(shard) {
    await fs.mkdir(path.join(CACHE_DIR, shard), { recursive: true });
}
function shardFromKey(key) {
    return key.substring(0, 2);
}
function filePathForKey(key) {
    // ':' is illegal in Windows filenames (parsed as NTFS alternate data stream specifier).
    // Sanitize for the path only; the original key is still used for cache lookups.
    const safeKey = key.replace(/:/g, '_');
    return path.join(CACHE_DIR, shardFromKey(key), `${safeKey}.json`);
}
exports.DiskCache = {
    async init() {
        await fs.mkdir(CACHE_DIR, { recursive: true });
        logger_1.logger.info(`Disk cache ready at ${CACHE_DIR}`);
    },
    /** Inspect-only helper for diagnostics — useful in tests and ops scripts. */
    getCacheDir() {
        return CACHE_DIR;
    },
    async get(key) {
        const filePath = filePathForKey(key);
        try {
            const raw = await fs.readFile(filePath, 'utf8');
            const entry = JSON.parse(raw);
            if (entry.v !== CACHE_VERSION) {
                await fs.unlink(filePath).catch(() => { });
                return null;
            }
            if (Date.now() > entry.cachedAt + entry.ttlMs) {
                await fs.unlink(filePath).catch(() => { });
                return null;
            }
            return entry.data;
        }
        catch {
            return null;
        }
    },
    async set(key, data, ttlSeconds) {
        const shard = shardFromKey(key);
        const filePath = filePathForKey(key);
        try {
            await ensureCacheDir(shard);
            const entry = {
                v: CACHE_VERSION,
                cachedAt: Date.now(),
                ttlMs: ttlSeconds * 1000,
                data
            };
            await fs.writeFile(filePath, JSON.stringify(entry), 'utf8');
        }
        catch (err) {
            logger_1.logger.warn('DiskCache write failed', { key, error: err?.message });
        }
    },
    async delete(key) {
        await fs.unlink(filePathForKey(key)).catch(() => { });
    },
    async clear() {
        await fs.rm(CACHE_DIR, { recursive: true, force: true });
        await fs.mkdir(CACHE_DIR, { recursive: true });
    }
};
//# sourceMappingURL=DiskCache.js.map