import type { OptimizationOutput } from '../../shared/optimizer.js';
import type {
  ChargerAvailability,
  ChargerStation,
  PlannedChargingStop,
  TripOptions,
} from '../../shared/types.js';
import type { LiveStation } from '../services/liveStatus.js';

const MAX_ROUNDS = 4;
/** Who charges now has left again later, so a full site only counts for stops close ahead. */
const FULL_MATTERS_WITHIN_MIN = 45;
const DEFECT_REPORT_MAX_AGE_MS = 24 * 3_600_000;

interface Problem {
  stop: PlannedChargingStop;
  status: ChargerAvailability;
  kind: 'defective' | 'full';
}

export type LoadStatus = (station: LiveStation) => Promise<ChargerAvailability | undefined>;

function minutesUntilArrival(
  opt: OptimizationOutput,
  index: number,
  options: TripOptions,
  now: number,
): number {
  const departure = Date.parse(options.departureTimeIso ?? '');
  const wait = Number.isFinite(departure) ? Math.max(0, departure - now) / 60_000 : 0;
  const share = opt.chargingStops[index].distanceFromStartKm / Math.max(1, opt.totalDistanceKm);
  const charged = opt.chargingStops
    .slice(0, index)
    .reduce((sum, s) => sum + s.chargeTimeMin + s.overheadTimeMin, 0);
  const stayed = opt.stays
    .filter((s) => s.distanceFromStartKm <= opt.chargingStops[index].distanceFromStartKm)
    .reduce((sum, s) => sum + s.minutes, 0);
  return wait + opt.drivingTimeMin * share + charged + stayed;
}

function isDefective(status: ChargerAvailability | undefined, now: number): boolean {
  if (!status || status.total === 0 || status.outOfService < status.total) return false;
  return now - Date.parse(status.updatedAt ?? '') <= DEFECT_REPORT_MAX_AGE_MS;
}

/**
 * Checks the live status of the chosen stops only (a whole corridor takes the service about
 * 20 seconds) and plans again without sites that are out of order, or full right ahead.
 */
export async function avoidUnusableStops({
  initial,
  chargers,
  options,
  lockedIds,
  excludedIds,
  loadStatus,
  optimize,
  now = Date.now(),
}: {
  initial: OptimizationOutput;
  chargers: ChargerStation[];
  options: TripOptions;
  lockedIds: string[];
  excludedIds: string[];
  loadStatus: LoadStatus;
  optimize: (chargers: ChargerStation[], excludedIds: string[]) => OptimizationOutput;
  now?: number;
}): Promise<{
  opt: OptimizationOutput;
  chargers: ChargerStation[];
  excludedIds: string[];
  warnings: string[];
}> {
  const locked = new Set(lockedIds);
  const handled = new Set<string>();
  const warnings: string[] = [];
  let opt = initial;
  let pool = chargers;
  let excluded = excludedIds;

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const statuses = await Promise.all(opt.chargingStops.map((s) => loadStatus(s.station)));
    const problems = opt.chargingStops.flatMap((stop, i): Problem[] => {
      const status = statuses[i];
      if (!status || handled.has(stop.station.id)) return [];
      if (isDefective(status, now)) return [{ stop, status, kind: 'defective' }];
      const full =
        !status.stale &&
        status.occupied > 0 &&
        status.available + status.unknown === 0 &&
        minutesUntilArrival(opt, i, options, now) <= FULL_MATTERS_WITHIN_MIN;
      return full ? [{ stop, status, kind: 'full' }] : [];
    });
    if (!problems.length) break;

    for (const { stop, status, kind } of problems) {
      const { id, name } = stop.station;
      // A replacement for an earlier problem may have dropped this stop already.
      if (!opt.chargingStops.some((s) => s.station.id === id)) continue;
      handled.add(id);
      if (locked.has(id)) {
        if (kind === 'defective')
          warnings.push(`„${name}“ meldet alle Ladepunkte außer Betrieb. Der Stopp ist fixiert.`);
        continue;
      }
      const nextPool =
        kind === 'full'
          ? pool.map((c) => (c.id === id ? { ...c, availability: status } : c))
          : pool;
      const nextExcluded = kind === 'defective' ? [...excluded, id] : excluded;
      const next = optimize(nextPool, nextExcluded);
      const goal = Math.min(opt.arrivalSocPct, options.minDestinationSocPct) - 1;
      const works = next.chargingStops.length > 0 && next.arrivalSocPct >= goal;
      if (!works) {
        if (kind === 'defective')
          warnings.push(
            `„${name}“ meldet alle Ladepunkte außer Betrieb. Eine Alternative wurde nicht gefunden.`,
          );
        continue;
      }
      if (!next.chargingStops.some((s) => s.station.id === id))
        warnings.push(
          kind === 'defective'
            ? `„${name}“ meldet alle Ladepunkte außer Betrieb und wurde ersetzt.`
            : `„${name}“ ist gerade voll belegt und wurde ersetzt.`,
        );
      opt = next;
      pool = nextPool;
      excluded = nextExcluded;
    }
  }
  return { opt, chargers: pool, excludedIds: excluded, warnings };
}

/** How many backups per stop get their live status checked. */
const BACKUPS_TO_CHECK = 2;

/** Adds the live status to the best backups and removes those that are out of order. */
export async function dropDefectiveBackups(
  stops: PlannedChargingStop[],
  loadStatus: LoadStatus,
  now = Date.now(),
): Promise<void> {
  await Promise.all(
    stops.map(async (stop) => {
      const checked = await Promise.all(
        stop.alternatives.slice(0, BACKUPS_TO_CHECK).map(async (backup) => {
          const availability = await loadStatus(backup);
          if (!availability) return backup;
          return isDefective(availability, now) ? null : { ...backup, availability };
        }),
      );
      stop.alternatives = [
        ...checked.filter((b) => b !== null),
        ...stop.alternatives.slice(BACKUPS_TO_CHECK),
      ];
    }),
  );
}
