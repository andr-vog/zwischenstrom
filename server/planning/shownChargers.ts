import type { ChargerStation, NetworkPreference } from '../../shared/types.js';

const SLICES = 40;
const PREFERENCE_ORDER: Record<NetworkPreference, number> = { prefer: 0, neutral: 1, avoid: 2 };

/**
 * Picks the chargers for the map. Every part of the route gets its share, so a dense area at the
 * start cannot use up the limit. Within a part, preferred networks and high power come first.
 */
export function chargersAlongRoute(
  chargers: ChargerStation[],
  totalDistanceKm: number,
  preferences: Record<string, NetworkPreference>,
  limit = 80,
): ChargerStation[] {
  if (chargers.length <= limit) return chargers;
  const rank = (c: ChargerStation) =>
    PREFERENCE_ORDER[(c.networkId && preferences[c.networkId]) || 'neutral'];
  const slices: ChargerStation[][] = Array.from({ length: SLICES }, () => []);
  for (const c of chargers) {
    const index = Math.floor((c.routeKm / Math.max(1, totalDistanceKm)) * SLICES);
    slices[Math.max(0, Math.min(SLICES - 1, index))].push(c);
  }
  for (const slice of slices) {
    slice.sort(
      (a, b) =>
        Number(Boolean(b.serways)) - Number(Boolean(a.serways)) ||
        rank(a) - rank(b) ||
        b.maxPowerKw - a.maxPowerKw ||
        a.distanceFromRouteKm - b.distanceFromRouteKm,
    );
  }
  const shown: ChargerStation[] = [];
  for (let round = 0; shown.length < limit; round++) {
    for (const slice of slices) {
      if (shown.length < limit && slice[round]) shown.push(slice[round]);
    }
  }
  return shown.sort((a, b) => a.routeKm - b.routeKm);
}
