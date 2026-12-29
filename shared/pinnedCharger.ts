/**
 * A charger the driver picked on the map need not be among those the route search returns. Its id
 * therefore carries the position, so it can be looked up again wherever the fixed stops are kept.
 */
const PINNED = /^pin:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?):(.+)$/;

export const pinnedChargerId = (c: { id: string; lat: number; lng: number }) =>
  PINNED.test(c.id) ? c.id : `pin:${c.lat.toFixed(5)},${c.lng.toFixed(5)}:${c.id}`;

export function parsePinnedChargerId(id: string) {
  const match = PINNED.exec(id);
  return match ? { lat: Number(match[1]), lng: Number(match[2]), stationId: match[3] } : null;
}
