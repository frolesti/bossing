import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import type { FileCacheService } from './cache.service.js';

describe('Persistent comparison cache', () => {
  let directory: string;
  let filename: string;
  let cache: FileCacheService;

  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(tmpdir(), 'bossing-cache-test-'));
    filename = path.join(directory, 'data', 'search-cache.json');
    vi.resetModules();
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(directory);
    try {
      const { FileCacheService } = await import('./cache.service.js');
      cache = new FileCacheService();
    } finally { cwd.mockRestore(); }
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(directory, { recursive: true });
  });

  it('restores persisted quotes and their original cache age after a restart', async () => {
    await cache.load();
    cache.set('price', { price: 0.83, scrapedAt: '2026-11-26T10:00:00.000Z' });
    await cache.save();
    const original = cache.get('price');
    const { FileCacheService } = await import('./cache.service.js');
    const restarted = new FileCacheService();
    await restarted.load();
    expect(restarted.get('price')).toEqual(original);
    expect(restarted.isValid('price', 60_000)).toBe(true);
  });

  it('coalesces overlapping saves without losing updates or exposing a partial JSON file', async () => {
    await cache.load();
    cache.set('original', 1);
    await cache.save();
    const previous = await fs.readFile(filename, 'utf-8');
    let release!: () => void;
    let started!: () => void;
    const writing = new Promise<void>(resolve => { started = resolve; });
    const pause = new Promise<void>(resolve => { release = resolve; });
    const writeFile = fs.writeFile.bind(fs);
    vi.spyOn(fs, 'writeFile').mockImplementationOnce(async (file, data, options) => {
      started();
      await pause;
      return writeFile(file, data, options);
    });
    cache.set('first', 2);
    await writing;
    try {
      cache.set('second', 3);
      expect(await fs.readFile(filename, 'utf-8')).toBe(previous);
    } finally { release(); }
    await cache.save();
    const saved = JSON.parse(await fs.readFile(filename, 'utf-8'));
    expect([saved.original.data, saved.first.data, saved.second.data]).toEqual([1, 2, 3]);
    expect(await fs.readdir(path.dirname(filename))).toEqual(['search-cache.json']);
  });

  it('preserves the previous file on write failure, reports it and permits a later save', async () => {
    await cache.load();
    cache.set('original', 1);
    await cache.save();
    const previous = await fs.readFile(filename, 'utf-8');
    const error = new Error('Disk unavailable');
    vi.spyOn(fs, 'rename').mockRejectedValueOnce(error);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    cache.set('updated', 2);
    await expect(cache.save()).rejects.toThrow('Disk unavailable');
    expect(log).toHaveBeenCalledWith('[Cache] Failed to save cache:', error);
    expect(await fs.readFile(filename, 'utf-8')).toBe(previous);
    expect(await fs.readdir(path.dirname(filename))).toEqual(['search-cache.json']);
    await cache.save();
    expect(JSON.parse(await fs.readFile(filename, 'utf-8')).updated.data).toBe(2);
  });

  it('does not consider expired or future-dated disk entries valid', async () => {
    await fs.mkdir(path.dirname(filename));
    await fs.writeFile(filename, JSON.stringify({
      old: { timestamp: Date.now() - 3_600_000, data: [] },
      future: { timestamp: Date.now() + 3_600_000, data: [] },
    }));
    await cache.load();
    expect(cache.isValid('old', 60_000)).toBe(false);
    expect(cache.isValid('future', 60_000)).toBe(false);
  });
});
