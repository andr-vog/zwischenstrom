import { mkdir, mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiApp } from '../server/app.js';
import { resetProviderBreakers } from '../server/lib/http.js';
import { createFileUpdater } from '../server/services/updater.js';
import { updatePhase, type UpdateInfo } from '../shared/update';
import { UpdateView } from '../src/components/settings/UpdateSection';
import { loadLiveSocConfig } from '../src/lib/storage';

const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);
const auth = { Authorization: 'Bearer token' };

async function server(options: { installed?: boolean; token?: string; status?: object } = {}) {
  const { installed = true, token = 'token', status } = options;
  const dataDir = await mkdtemp(path.join(tmpdir(), 'update-'));
  const dir = path.join(dataDir, 'update');
  if (installed) {
    await mkdir(dir);
    await writeFile(
      path.join(dir, 'status.json'),
      JSON.stringify(status ?? { state: 'idle', version: '', reason: '', at: '2026-12-25T20:00Z' }),
    );
  }
  const app = createApiApp(() => ({
    API_TOKEN: token,
    APP_VERSION: OLD,
    UPDATER: createFileUpdater(dataDir),
  }));
  return { app, files: () => readdir(dir) };
}

const run = (head_sha: string, status = 'completed', conclusion: string | null = 'success') => ({
  head_sha,
  status,
  conclusion,
  updated_at: '2026-12-25T22:55:00Z',
});

describe('update routes', () => {
  const github = vi.fn<(url: string) => Promise<Response>>();
  beforeEach(() => {
    resetProviderBreakers();
    github.mockReset();
    vi.stubGlobal('fetch', github);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('offers the newest finished build with its changes and asks GitHub only once', async () => {
    github.mockImplementation(async (url) =>
      url.includes('/compare/')
        ? Response.json({
            commits: [
              { commit: { message: 'Older change (#7)\n\nDetails' } },
              { commit: { message: 'Newer change' } },
            ],
          })
        : Response.json({
            workflow_runs: [run('c'.repeat(40), 'in_progress', null), run(NEW), run(OLD)],
          }),
    );
    const { app } = await server();
    for (let i = 0; i < 2; i++) {
      const info = (await (
        await app.request('/api/update', { headers: auth })
      ).json()) as UpdateInfo;
      expect(info).toMatchObject({
        current: OLD,
        available: true,
        latest: { version: NEW },
        building: true,
        changes: ['Newer change', 'Older change'],
      });
    }
    expect(github).toHaveBeenCalledTimes(2);
    expect(github.mock.calls[1][0]).toContain(`/compare/${OLD}...${NEW}`);
  });

  it('still answers when GitHub does not', async () => {
    github.mockImplementation(async () => new Response('', { status: 403 }));
    const { app } = await server();
    const res = await app.request('/api/update', { headers: auth });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ current: OLD, latest: null });
  });

  it('hands over a request once and never without a token', async () => {
    const { app, files } = await server();
    expect((await app.request('/api/update', { method: 'POST' })).status).toBe(401);
    expect(await files()).toEqual(['status.json']);

    const res = await app.request('/api/update', { method: 'POST', headers: auth });
    expect(res.status).toBe(202);
    expect(updatePhase((await res.json()) as UpdateInfo, Date.now())).toBe('busy');
    expect(await files()).toEqual(['request', 'status.json']);
    expect(github).not.toHaveBeenCalled();
  });

  it('refuses without the updater or on a server without API_TOKEN', async () => {
    for (const options of [{ installed: false }, { token: '' }]) {
      const { app } = await server(options);
      const res = await app.request('/api/update', { method: 'POST', headers: auth });
      expect(res.status).toBe(409);
    }
  });

  it('does not ask again while an update runs', async () => {
    const { app, files } = await server({
      status: { state: 'running', at: new Date().toISOString() },
    });
    expect((await app.request('/api/update', { method: 'POST', headers: auth })).status).toBe(202);
    expect(await files()).toEqual(['status.json']);
  });
});

describe('update tab', () => {
  const now = Date.parse('2026-12-25T23:00:00Z');
  const at = '2026-12-25T22:59:30Z';
  const base: UpdateInfo = {
    current: OLD,
    available: true,
    status: { state: 'idle', at },
    requestedAt: null,
    latest: { version: NEW, builtAt: at },
    building: false,
    changes: ['Newer change'],
  };
  const render = (patch: Partial<UpdateInfo>, started = false) =>
    renderToStaticMarkup(
      <UpdateView
        info={{ ...base, ...patch }}
        error=""
        now={now}
        started={started}
        onStart={() => {}}
        onRefresh={() => {}}
        onReload={() => {}}
      />,
    );

  it('shows the button only when there is something to install', () => {
    expect(render({})).toContain('Jetzt aktualisieren');
    expect(render({})).toContain('Newer change');
    expect(render({ current: NEW })).toContain('Aktuell');
    expect(render({ current: NEW })).not.toContain('Jetzt aktualisieren');
    const missing = render({ available: false, status: null });
    expect(missing).toContain('noch nicht eingerichtet');
    expect(missing).not.toContain('Jetzt aktualisieren');
  });

  it('follows an update to its end', () => {
    expect(render({ requestedAt: at })).toContain('Update läuft');
    expect(render({ status: { state: 'running', at } })).not.toContain('Jetzt aktualisieren');
    const done = render({ current: NEW, status: { state: 'done', version: NEW, at } }, true);
    expect(done).toContain('App neu laden');
    expect(render({ status: { state: 'rolled_back', at } })).toContain('wieder die bisherige');
    expect(render({ status: { state: 'failed', reason: 'pull', at } })).toContain(
      'konnte nicht geladen werden',
    );
    expect(render({ requestedAt: '2026-12-25T22:50:00Z' })).toContain('nicht abgeschlossen');
  });
});

describe('battery level without a setting', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('always comes from the server, also on a device where another source was chosen', () => {
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ provider: 'none' }) });
    expect(loadLiveSocConfig().provider).toBe('webhook');
  });
});
