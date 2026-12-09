import { Redis } from 'ioredis';
import { env } from '../config/env.js';

export interface CacheClient {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, ttlSeconds: number): Promise<void>;
  del(key: string): Promise<void>;
  invalidatePrefix(prefix: string): Promise<void>;
  incrWithExpiry(key: string, ttlSeconds: number): Promise<number>;
  getBackendType(): 'redis' | 'memory';
  close(): Promise<void>;
}

interface MemoryEntry {
  value: string;
  expiresAt: number;
}

class MemoryCacheClient implements CacheClient {
  private readonly store = new Map<string, MemoryEntry>();
  private readonly counters = new Map<string, { count: number; expiresAt: number }>();

  async get<T>(key: string): Promise<T | null> {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return JSON.parse(entry.value) as T;
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    this.store.set(key, {
      value: JSON.stringify(value),
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
  }

  async del(key: string): Promise<void> {
    this.store.delete(key);
  }

  async invalidatePrefix(prefix: string): Promise<void> {
    for (const key of this.store.keys()) {
      if (key.startsWith(prefix)) {
        this.store.delete(key);
      }
    }
  }

  async incrWithExpiry(key: string, ttlSeconds: number): Promise<number> {
    const now = Date.now();
    const existing = this.counters.get(key);
    if (!existing || now > existing.expiresAt) {
      this.counters.set(key, { count: 1, expiresAt: now + ttlSeconds * 1000 });
      return 1;
    }
    existing.count += 1;
    return existing.count;
  }

  getBackendType(): 'memory' {
    return 'memory';
  }

  async close(): Promise<void> {
    this.store.clear();
    this.counters.clear();
  }
}

class RedisCacheClient implements CacheClient {
  constructor(private readonly client: Redis) {}

  async get<T>(key: string): Promise<T | null> {
    const raw = await this.client.get(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    await this.client.set(key, JSON.stringify(value), 'EX', ttlSeconds);
  }

  async del(key: string): Promise<void> {
    await this.client.del(key);
  }

  async invalidatePrefix(prefix: string): Promise<void> {
    let cursor = '0';
    do {
      const [nextCursor, keys] = await this.client.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 100);
      cursor = nextCursor;
      if (keys.length > 0) {
        await this.client.del(...keys);
      }
    } while (cursor !== '0');
  }

  async incrWithExpiry(key: string, ttlSeconds: number): Promise<number> {
    const count = await this.client.incr(key);
    if (count === 1) {
      await this.client.expire(key, ttlSeconds);
    }
    return count;
  }

  getBackendType(): 'redis' {
    return 'redis';
  }

  async close(): Promise<void> {
    await this.client.quit();
  }
}

let cacheInstance: CacheClient | null = null;

export async function initCache(): Promise<CacheClient> {
  if (cacheInstance) return cacheInstance;

  if (env.REDIS_URL) {
    try {
      const redis = new Redis(env.REDIS_URL, {
        maxRetriesPerRequest: 2,
        lazyConnect: true,
        connectTimeout: 3000,
      });
      await redis.connect();
      await redis.ping();
      cacheInstance = new RedisCacheClient(redis);
      return cacheInstance;
    } catch (err) {
      console.warn('Redis unavailable, falling back to in-memory cache:', (err as Error).message);
    }
  }

  cacheInstance = new MemoryCacheClient();
  return cacheInstance;
}

export function getCache(): CacheClient {
  if (!cacheInstance) {
    cacheInstance = new MemoryCacheClient();
  }
  return cacheInstance;
}

export function orgDashboardCacheKey(orgId: string, date: string, deptId?: string): string {
  return `dash:${orgId}:${date}:${deptId ?? 'all'}`;
}

export async function invalidateOrgDashboardCache(orgId: string): Promise<void> {
  await getCache().invalidatePrefix(`dash:${orgId}:`);
}
