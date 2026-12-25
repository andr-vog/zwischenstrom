export type UpdaterState = 'idle' | 'running' | 'done' | 'failed' | 'rolled_back';

/** Written by deploy/zwischenstrom-update on the host. */
export interface UpdaterStatus {
  state: UpdaterState;
  /** Commit the updater installed or tried to install. */
  version?: string;
  reason?: 'pull' | 'version' | 'start';
  at: string;
}

export interface UpdateProgress {
  /** Commit of the running server; null for a build that does not know it. */
  current: string | null;
  /** The host has the updater set up. */
  available: boolean;
  status: UpdaterStatus | null;
  /** Set while a request waits for the updater. */
  requestedAt: string | null;
}

export interface UpdateOffer {
  /** Newest version with a finished image; null when it could not be looked up. */
  latest: { version: string; builtAt: string } | null;
  /** A newer version is still being built. */
  building: boolean;
  /** Titles of the changes since the running version, newest first. */
  changes: string[];
}

export type UpdateInfo = UpdateProgress & UpdateOffer;

/** An image download on a slow line plus the health checks stay well below this. */
const RUN_LIMIT_MS = 20 * 60_000;
/** systemd reacts to the request within a second or two. */
const PICKUP_LIMIT_MS = 60_000;

export type UpdatePhase =
  'unavailable' | 'ready' | 'busy' | 'done' | 'failed' | 'rolled_back' | 'stuck';

export function updatePhase(p: UpdateProgress, now: number): UpdatePhase {
  if (!p.available || !p.status) return 'unavailable';
  const age = (iso: string) => now - Date.parse(iso);
  if (p.status.state === 'running') return age(p.status.at) < RUN_LIMIT_MS ? 'busy' : 'stuck';
  if (p.requestedAt) return age(p.requestedAt) < PICKUP_LIMIT_MS ? 'busy' : 'stuck';
  return p.status.state === 'idle' ? 'ready' : p.status.state;
}

export function shortVersion(version: string): string {
  return version.slice(0, 7);
}
