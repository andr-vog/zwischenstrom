import { getNetworkById, matchNetworkId } from '../../shared/networks.js';
import { haversineDistanceM } from '../../shared/physics.js';
import type { ChargerStation, FastChargeWish, LatLng, TripOptions } from '../../shared/types.js';

/** A charger counts as "at the waypoint" up to this distance. */
export const AT_WAYPOINT_M = 1200;
const MIN_POWER_KW = 50;
/** More than this makes no difference to the choice. */
const ENOUGH_POWER_KW = 150;

export interface WaypointCharge extends LatLng {
  label: string;
  wish: FastChargeWish;
  /** Position of the waypoint on the route. */
  routeKm: number;
}

const networkOf = (c: ChargerStation) => c.networkId ?? matchNetworkId(`${c.operator} ${c.name}`);

/**
 * Turns "charge at this waypoint" into one fixed stop with its level, so the rest is planned
 * around it. A charger the driver has fixed there already stays the choice.
 */
export function chargeAtWaypoints(
  chargers: ChargerStation[],
  visits: WaypointCharge[],
  options: TripOptions,
  lockedIds: string[],
  excludedIds: string[],
) {
  const locked = [...lockedIds];
  const targets = { ...options.chargeTargets };
  const chosen = new Map<string, ChargerStation>();
  const warnings: string[] = [];

  for (const visit of visits) {
    const nearby = chargers.filter(
      (c) =>
        !excludedIds.includes(c.id) &&
        !chosen.has(c.id) &&
        c.maxPowerKw >= MIN_POWER_KW &&
        haversineDistanceM(visit, c) <= AT_WAYPOINT_M,
    );
    const { network, toSocPct } = visit.wish;
    const wanted = network ? nearby.filter((c) => networkOf(c) === network) : nearby;
    const rank = (c: ChargerStation) => [
      lockedIds.includes(c.id) ? 1 : 0,
      { prefer: 2, neutral: 1, avoid: 0 }[
        options.networkPreferences?.[networkOf(c) ?? ''] ?? 'neutral'
      ],
      Math.min(c.maxPowerKw, ENOUGH_POWER_KW),
      c.stallCount ?? 0,
      -haversineDistanceM(visit, c),
    ];
    const best = (list: ChargerStation[]) =>
      [...list].sort((a, b) => {
        const other = rank(b);
        const diff = rank(a).map((value, i) => other[i] - value);
        return diff.find((d) => d !== 0) ?? 0;
      })[0];
    const fixedByDriver = nearby.find((c) => lockedIds.includes(c.id));
    const station = fixedByDriver ?? best(wanted) ?? best(nearby);
    if (!station) {
      warnings.push(`Am Zwischenziel „${visit.label}“ wurde kein Schnelllader gefunden.`);
      continue;
    }
    if (network && !wanted.length && !fixedByDriver) {
      const name = getNetworkById(network)?.name ?? network;
      warnings.push(
        `Kein Lader von ${name} am Zwischenziel „${visit.label}“. Geplant ist „${station.name}“.`,
      );
    }
    chosen.set(station.id, { ...station, atWaypoint: visit.label, routeKm: visit.routeKm });
    if (!locked.includes(station.id)) locked.push(station.id);
    // A level chosen on the stop itself wins over the one set at the waypoint.
    targets[station.id] ??= toSocPct;
  }

  return {
    chargers: chargers.map((c) => chosen.get(c.id) ?? c),
    lockedIds: locked,
    options: chosen.size ? { ...options, chargeTargets: targets } : options,
    /** Chargers the stop before may charge just enough to reach. */
    waypointIds: [...chosen.keys()],
    warnings,
  };
}
