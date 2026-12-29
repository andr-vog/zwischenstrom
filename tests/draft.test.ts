import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadDraft, saveDraft } from '../src/lib/draft';
import { createPlannerStore } from '../src/state/planner';

const cologne = { label: 'Köln', lat: 50.94, lng: 6.96 };
const home = { id: 'h', label: 'Zuhause', lat: 48.7, lng: 9.2, tag: 'home' };

beforeEach(() => {
  const data = new Map([['sbrp_home_place_v1', JSON.stringify(home)]]);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it('does not start at home without a remembered input', () => {
  expect(createPlannerStore().getState().origin).toBeNull();
});

it('restores the input, including round trip and a half-finished one', () => {
  saveDraft({ origin: cologne, destination: null, waypoints: [null], roundTrip: true });
  const state = createPlannerStore().getState();
  expect(state.origin).toEqual(cologne);
  expect(state.waypoints).toEqual([null]);
  expect(state.options.roundTrip).toBe(true);
});

it('locates a start at the device position anew', () => {
  const here = { label: 'Mein Standort', lat: 50, lng: 8 };
  saveDraft({ origin: here, destination: cologne, waypoints: [], roundTrip: false });
  expect(loadDraft()).toMatchObject({ origin: null, destination: cologne });
});
