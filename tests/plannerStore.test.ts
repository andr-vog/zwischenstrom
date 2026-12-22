import { afterEach, expect, it, vi } from 'vitest';
import { createPlannerStore } from '../src/state/planner';

afterEach(() => {
  vi.unstubAllGlobals();
});
it('isolates planner sessions and applies functional updates to the latest state', () => {
  vi.stubGlobal('localStorage', { getItem: () => null });
  const a = createPlannerStore(),
    b = createPlannerStore();
  const listener = vi.fn();
  const unsubscribe = a.subscribe(listener);
  const actions = a.getState();
  actions.setCardView('home');
  expect(listener).not.toHaveBeenCalled();
  actions.setWaypoints((list) => [...list, null]);
  actions.setWaypoints((list) => [...list, actions.origin]);
  expect(a.getState().waypoints).toEqual([null, actions.origin]);
  expect(b.getState().waypoints).toEqual([]);
  expect(listener).toHaveBeenCalledTimes(2);
  unsubscribe();
});
