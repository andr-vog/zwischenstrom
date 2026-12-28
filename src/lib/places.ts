import type { FastChargeWish, StayOptions } from '../../shared/types';

export interface SelectedPlace {
  label: string;
  lat: number;
  lng: number;
  /** Break at this place; used for waypoints and the turning point of a round trip. */
  stay?: StayOptions;
  fastCharge?: FastChargeWish;
}
export interface LocalPlaceOption extends SelectedPlace {
  id: string;
  address?: string;
  kind: 'home' | 'work' | 'favorite' | 'recent';
}
export type PlaceEditorMode = 'home' | 'work' | 'favorite';
const FRANKFURT: SelectedPlace = { label: 'Frankfurt am Main', lat: 50.1109, lng: 8.6821 };

export const QUICK_ROUTES: Array<{
  label: string;
  origin: SelectedPlace;
  destination: SelectedPlace;
}> = [
  { label: 'Berlin', lat: 52.52, lng: 13.405 },
  { label: 'Hamburg', lat: 53.5511, lng: 9.9937 },
  { label: 'Köln', lat: 50.9375, lng: 6.9603 },
  { label: 'München', lat: 48.1351, lng: 11.582 },
].map((destination) => ({
  label: `Frankfurt → ${destination.label}`,
  origin: FRANKFURT,
  destination,
}));

export type CardView = 'home' | 'destinations' | 'places' | 'saved' | 'result' | 'drive';

export function isSameCoords(
  a: { lat: number; lng: number } | null | undefined,
  b: { lat: number; lng: number } | null | undefined,
): boolean {
  if (!a || !b) return false;
  return Math.abs(a.lat - b.lat) < 0.002 && Math.abs(a.lng - b.lng) < 0.002;
}

/** The same address, a few metres at most; `isSameCoords` also accepts places nearby. */
export function isSameSpot(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): boolean {
  return Math.abs(a.lat - b.lat) < 0.0001 && Math.abs(a.lng - b.lng) < 0.0001;
}

/**
 * Removes redundant `Foo (Foo...)` suffixes and avoids repeating the label inside parentheses.
 */
export function cleanPlaceLabel(label: string, address?: string): string {
  const trimmed = label.trim();
  const base = trimmed.replace(/\s*\(([^)]*)\)\s*$/, (_, inner: string) => {
    const cleanBase = trimmed.slice(0, trimmed.lastIndexOf('(')).trim().toLowerCase();
    const cleanInner = inner.trim().toLowerCase();
    return cleanInner && (cleanBase.startsWith(cleanInner) || cleanInner.startsWith(cleanBase))
      ? ''
      : ` (${inner.trim()})`;
  });
  if (!address) return base;
  const firstPart = address.split(',')[0].trim();
  if (!firstPart) return base;
  const baseLower = base.toLowerCase();
  const partLower = firstPart.toLowerCase();
  if (baseLower === partLower || baseLower.includes(partLower) || partLower.includes(baseLower)) {
    return base;
  }
  return `${base} (${firstPart})`;
}

export function toSelectedPlace(place: {
  label: string;
  address?: string;
  lat: number;
  lng: number;
}): SelectedPlace {
  return {
    label: cleanPlaceLabel(place.label, place.address),
    lat: place.lat,
    lng: place.lng,
  };
}
