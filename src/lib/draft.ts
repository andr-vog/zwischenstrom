import type { SelectedPlace } from './places';

/** What the driver is planning right now and planned last, kept across app restarts. */
export interface Journey {
  origin: SelectedPlace | null;
  destination: SelectedPlace | null;
  waypoints: Array<SelectedPlace | null>;
  roundTrip: boolean;
}

const DRAFT_KEY = 'zwischenstrom_draft_v1';
const LAST_PLANNED_KEY = 'zwischenstrom_last_planned_v1';

/** Names of a start that means "wherever the device is", not a fixed address. */
const DEVICE_LABELS = ['Mein Standort', 'My location', 'Aktuelle Position'];

export function isDevicePosition(place: SelectedPlace | null): boolean {
  return Boolean(place && DEVICE_LABELS.includes(place.label));
}

function read(key: string): Journey | null {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null') as Journey | null;
    return saved && Array.isArray(saved.waypoints) ? saved : null;
  } catch {
    return null;
  }
}

function write(key: string, journey: Journey): void {
  try {
    localStorage.setItem(key, JSON.stringify(journey));
  } catch {
    // Storage full or blocked: the planning is just not there after a restart.
  }
}

/** A start at the device position comes back empty, to be located anew. */
export function loadDraft(): Journey | null {
  const draft = read(DRAFT_KEY);
  return draft && isDevicePosition(draft.origin) ? { ...draft, origin: null } : draft;
}
export const saveDraft = (journey: Journey) => write(DRAFT_KEY, journey);
export const loadLastPlanned = () => read(LAST_PLANNED_KEY);
export const saveLastPlanned = (journey: Journey) => write(LAST_PLANNED_KEY, journey);
