import fs from 'fs/promises';
import path from 'path';
import { randomUUID } from 'node:crypto';

const CACHE_FILE = path.join(process.cwd(), 'data', 'search-cache.json');

export interface CacheEntry<T> {
  timestamp: number;
  data: T;
}

export class FileCacheService {
  private cache = new Map<string, CacheEntry<unknown>>();
  private pendingSave: Promise<void> | undefined;
  private dirty = false;

  async load() {
    try {
      await fs.mkdir(path.dirname(CACHE_FILE), { recursive: true });
      const content = await fs.readFile(CACHE_FILE, 'utf-8');
      const json = JSON.parse(content);
      this.cache = new Map(Object.entries(json));
      console.log(`[Cache] Loaded ${this.cache.size} entries from disk.`);
    } catch (error) {
        if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) {
            console.warn('[Cache] Failed to load cache from disk:', error);
        }
      this.cache = new Map();
    }
  }

  save(): Promise<void> {
    this.dirty = true;
    if (!this.pendingSave) {
      this.pendingSave = this.persist().finally(() => { this.pendingSave = undefined; });
    }
    return this.pendingSave;
  }

  private async persist(): Promise<void> {
    await fs.mkdir(path.dirname(CACHE_FILE), { recursive: true });
    while (this.dirty) {
      this.dirty = false;
      const temporaryFile = `${CACHE_FILE}.${randomUUID()}.tmp`;
      try {
        await fs.writeFile(temporaryFile, JSON.stringify(Object.fromEntries(this.cache)), 'utf-8');
        await fs.rename(temporaryFile, CACHE_FILE);
      } catch (error) {
        await fs.unlink(temporaryFile).catch(cleanupError => {
          if (cleanupError.code !== 'ENOENT') console.error('[Cache] Failed to remove temporary file:', cleanupError);
        });
        throw error;
      }
    }
    console.log('[Cache] Persisted to disk.');
  }

  get<T>(key: string): CacheEntry<T> | undefined {
    return this.cache.get(key) as CacheEntry<T> | undefined;
  }

  set<T>(key: string, data: T) {
    this.cache.set(key, { timestamp: Date.now(), data });
    void this.save().catch(error => console.error('[Cache] Failed to save cache:', error));
  }

  has(key: string): boolean {
    return this.cache.has(key);
  }
  
  // Helper to check validity based on TTL
  isValid(key: string, ttlMs: number): boolean {
      const entry = this.get(key);
      if (!entry) return false;
      const age = Date.now() - entry.timestamp;
      return age >= 0 && age < ttlMs;
  }
}

export const fileCache = new FileCacheService();
