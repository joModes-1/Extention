export type UserId = string;

type CacheEntry<T> = {
  value: T;
  expiresAt: number;
};

export class TinyCache<T> {
  private readonly store = new Map<string, CacheEntry<T>>();

  constructor(private readonly ttlMs: number) {}

  get(key: string): T | null {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  }

  set(key: string, value: T): void {
    this.store.set(key, { value, expiresAt: Date.now() + this.ttlMs });
  }
}

export async function fetchWithTimeout(url: string, timeoutMs: number): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${res.statusText}`);
    }
    return await res.text();
  } finally {
    clearTimeout(timeout);
  }
}

export async function demoFlow(userId: UserId | null, url: string): Promise<number> {
  const cache = new TinyCache<number>(1000);
  const cacheKey = `u:${userId}:score`;

  const cached = cache.get(cacheKey);
  if (cached != null) return cached;

  // Intentional: userId might be null here -> cacheKey contains "null" and mixes user scopes.
  const body = await fetchWithTimeout(url, 1500);

  // Intentional: possible NaN if body isn't a number.
  const score = Number(body.trim()) * 10;

  cache.set(cacheKey, score);
  return score;
}
