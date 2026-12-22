import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createFileKv } from '../server/services/fileKv.js';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ortinga-filekv-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('File-backed persistent KV for Docker / self-hosting', () => {
  it('persists values atomically across separate store instances', async () => {
    const dir = await makeTempDir();
    const kv1 = createFileKv(dir);

    expect(await kv1.get('missing')).toBeNull();
    await kv1.put('profile', JSON.stringify({ name: 'Test EV', soc: 77 }));
    await kv1.put('route', JSON.stringify({ dest: 'Wien' }));

    // Fresh instance simulates container restart
    const kv2 = createFileKv(dir);
    expect(JSON.parse((await kv2.get('profile'))!)).toEqual({ name: 'Test EV', soc: 77 });
    expect(JSON.parse((await kv2.get('route'))!)).toEqual({ dest: 'Wien' });
  });

  it('expires entries when expirationTtl elapses', async () => {
    const dir = await makeTempDir();
    const kv = createFileKv(dir);
    await kv.put('ephemeral', 'hello', { expirationTtl: 0.05 });
    expect(await kv.get('ephemeral')).toBe('hello');
    await new Promise((r) => setTimeout(r, 75));
    expect(await kv.get('ephemeral')).toBeNull();
  });
});
