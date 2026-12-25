import type { UpdateOffer } from '../../shared/update.js';
import { providerFetch } from '../lib/http.js';

const API = 'https://api.github.com/repos/andr-vog/zwischenstrom';
/** GitHub allows 60 requests per hour without a key. */
const CACHE_MS = 3 * 60_000;
const MAX_CHANGES = 20;

interface WorkflowRun {
  head_sha: string;
  status: string;
  conclusion: string | null;
  updated_at: string;
}

async function getJson<T>(url: string): Promise<T> {
  const res = await providerFetch(url, {
    provider: 'github',
    timeoutMs: 8000,
    headers: { Accept: 'application/vnd.github+json' },
  });
  if (!res.ok) throw new Error(`GitHub HTTP ${res.status}`);
  return (await res.json()) as T;
}

async function lookUp(current: string | null): Promise<UpdateOffer> {
  // Only versions whose image is finished can be installed, so ask for the builds.
  const { workflow_runs: runs } = await getJson<{ workflow_runs: WorkflowRun[] }>(
    `${API}/actions/workflows/image.yml/runs?branch=main&per_page=10`,
  );
  const built = runs.find((r) => r.conclusion === 'success');
  const offer: UpdateOffer = {
    latest: built ? { version: built.head_sha, builtAt: built.updated_at } : null,
    building: runs.length > 0 && runs[0].status !== 'completed',
    changes: [],
  };
  if (!built || !current || built.head_sha === current) return offer;
  // The titles are only extra information: the update works without them.
  const compared = await getJson<{ commits: { commit: { message: string } }[] }>(
    `${API}/compare/${current}...${built.head_sha}`,
  ).catch(() => null);
  offer.changes = (compared?.commits ?? [])
    .map((c) => c.commit.message.split('\n')[0].replace(/ \(#\d+\)$/, ''))
    .reverse()
    .slice(0, MAX_CHANGES);
  return offer;
}

export function createReleaseLookup(now: () => number = Date.now) {
  let cached: { at: number; offer: UpdateOffer } | null = null;
  return async (current: string | null): Promise<UpdateOffer> => {
    if (cached && now() - cached.at < CACHE_MS) return cached.offer;
    const offer = await lookUp(current);
    cached = { at: now(), offer };
    return offer;
  };
}
