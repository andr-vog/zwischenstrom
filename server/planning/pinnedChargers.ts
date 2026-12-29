import { parsePinnedChargerId } from '../../shared/pinnedCharger.js';
import { haversineDistanceM } from '../../shared/physics.js';
import type { ChargerStation } from '../../shared/types.js';
import { sameStation } from '../services/mobidataChargers.js';

/** How far the found site may lie from where the driver picked it. */
const SAME_PLACE_M = 250;

export const pinnedPlaces = (ids: string[]) => ids.flatMap((id) => parsePinnedChargerId(id) ?? []);

/**
 * Puts the chargers picked on the map among the candidates, under the id they were picked with.
 * The same site from the route search is replaced, so it cannot appear twice.
 */
export function addPinnedChargers(
  chargers: ChargerStation[],
  found: ChargerStation[],
  lockedIds: string[],
): { chargers: ChargerStation[]; missing: number } {
  let result = chargers;
  let missing = 0;
  for (const id of lockedIds) {
    const pin = parsePinnedChargerId(id);
    if (!pin) continue;
    const near = [...found, ...result]
      .map((c) => ({ c, m: haversineDistanceM(pin, c) }))
      .filter(({ m }) => m <= SAME_PLACE_M)
      .sort((a, b) => a.m - b.m);
    // Neighbouring sites of two operators are close together, so the picked entry wins.
    const station = (near.find(({ c }) => c.id === pin.stationId) ?? near[0])?.c;
    if (!station) {
      missing += 1;
      continue;
    }
    result = [
      ...result.filter((c) => c.id !== station.id && !sameStation(c, station)),
      { ...station, id },
    ].sort((a, b) => a.routeKm - b.routeKm);
  }
  return { chargers: result, missing };
}
