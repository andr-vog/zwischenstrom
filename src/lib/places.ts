export interface SelectedPlace {
  label: string;
  lat: number;
  lng: number;
}
export interface LocalPlaceOption extends SelectedPlace {
  id: string;
  address?: string;
  kind: 'home' | 'work' | 'favorite' | 'recent';
}
export type PlaceEditorMode = 'home' | 'work' | 'favorite';
export const QUICK_ROUTES: Array<{
  label: string;
  origin: SelectedPlace;
  destination: SelectedPlace;
}> = [
  {
    label: 'Graz → Wien',
    origin: { label: 'Graz', lat: 47.0707, lng: 15.4395 },
    destination: { label: 'Wien', lat: 48.2082, lng: 16.3738 },
  },
  {
    label: 'Graz → Salzburg',
    origin: { label: 'Graz', lat: 47.0707, lng: 15.4395 },
    destination: { label: 'Salzburg', lat: 47.8095, lng: 13.055 },
  },
  {
    label: 'Graz → Innsbruck',
    origin: { label: 'Graz', lat: 47.0707, lng: 15.4395 },
    destination: { label: 'Innsbruck', lat: 47.2692, lng: 11.4041 },
  },
  {
    label: 'Graz → München',
    origin: { label: 'Graz', lat: 47.0707, lng: 15.4395 },
    destination: { label: 'München', lat: 48.1351, lng: 11.582 },
  },
];

export type CardView = 'home' | 'destinations' | 'places' | 'saved' | 'result' | 'drive';

export function isSameCoords(
  a: { lat: number; lng: number } | null | undefined,
  b: { lat: number; lng: number } | null | undefined,
): boolean {
  if (!a || !b) return false;
  return Math.abs(a.lat - b.lat) < 0.002 && Math.abs(a.lng - b.lng) < 0.002;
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
