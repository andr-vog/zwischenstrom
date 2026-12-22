import type { RoutePlanResponse } from '../../shared/types';
import type { CardView, SelectedPlace } from './places';

/**
 * The active trip (plan + its inputs + which card was open), persisted so that a reload,
 * an OS kill of the PWA or a service-worker update does not lose a route mid-drive.
 */
export interface TripSession {
  plan: RoutePlanResponse;
  plannedInputs: string;
  adjustment: number;
  origin: SelectedPlace | null;
  destination: SelectedPlace | null;
  waypoints: Array<SelectedPlace | null>;
  cardView: CardView;
  savedAt: number;
}

const KEY = 'sbrp_trip_session_v1';
/** A session older than this is a previous trip, not an interrupted one. */
export const TRIP_SESSION_MAX_AGE_MS = 18 * 60 * 60 * 1000;

export function loadTripSession(nowMs = Date.now()): TripSession | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const session = JSON.parse(raw) as TripSession;
    if (
      !session?.plan ||
      !Array.isArray(session.plan.geometry) ||
      typeof session.savedAt !== 'number' ||
      nowMs - session.savedAt > TRIP_SESSION_MAX_AGE_MS
    ) {
      localStorage.removeItem(KEY);
      return null;
    }
    return session;
  } catch {
    return null;
  }
}

export function saveTripSession(session: Omit<TripSession, 'savedAt'>, nowMs = Date.now()): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...session, savedAt: nowMs }));
  } catch {
    // Quota exceeded (large geometry): the trip simply is not restorable after a reload.
  }
}

export function clearTripSession(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}
