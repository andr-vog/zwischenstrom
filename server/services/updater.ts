import fs from 'node:fs/promises';
import path from 'node:path';
import type { UpdaterState, UpdaterStatus } from '../../shared/update.js';

/** Hands an update request to the updater on the host and reads what it reports. */
export interface Updater {
  status(): Promise<UpdaterStatus | null>;
  requestedAt(): Promise<string | null>;
  request(): Promise<void>;
}

const STATES: UpdaterState[] = ['idle', 'running', 'done', 'failed', 'rolled_back'];

/**
 * The container never gets access to Docker. It only creates an empty file in its own data
 * folder; systemd on the host sees it and runs deploy/zwischenstrom-update, which decides on
 * its own what to install.
 */
export function createFileUpdater(dataDir: string): Updater {
  const dir = path.join(dataDir, 'update');
  const requestFile = path.join(dir, 'request');
  return {
    async status() {
      try {
        const raw = JSON.parse(await fs.readFile(path.join(dir, 'status.json'), 'utf-8')) as {
          [key in keyof UpdaterStatus]?: string;
        };
        const state = STATES.find((s) => s === raw.state);
        if (!state || !raw.at || Number.isNaN(Date.parse(raw.at))) return null;
        return {
          state,
          at: raw.at,
          version: raw.version || undefined,
          reason: (raw.reason || undefined) as UpdaterStatus['reason'],
        };
      } catch {
        return null;
      }
    },
    async requestedAt() {
      try {
        return (await fs.stat(requestFile)).mtime.toISOString();
      } catch {
        return null;
      }
    },
    async request() {
      await fs.writeFile(requestFile, '');
    },
  };
}
