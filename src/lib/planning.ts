import { planningVehicle } from '../../shared/calibration';
import type {
  CalibrationEntry,
  DrivenSegment,
  RoutePlanRequest,
  RoutePlanResponse,
  SavedRoutePlan,
  StationNote,
  TripOptions,
  VehicleProfile,
} from '../../shared/types';
import { deviationsKm } from './alternativeRoute';
import type { SelectedPlace } from './places';

export class LatestRequest {
  private request?: AbortController;
  start() {
    this.cancel();
    this.request = new AbortController();
    return this.request.signal;
  }
  cancel() {
    this.request?.abort();
  }
}

export interface PlanRequestInput {
  origin: SelectedPlace | null;
  destination: SelectedPlace | null;
  waypoints: Array<SelectedPlace | null>;
  vehicle: VehicleProfile;
  options: TripOptions;
  calibrationHistory: CalibrationEntry[];
  /** Recorded driving to learn from (segmentModel.ts). */
  drivenSegments?: DrivenSegment[];
  stationNotes: StationNote[];
  lockedChargerIds: string[];
  excludedChargerIds: string[];
  tomtomKey?: string;
  econtrolKey?: string;
  ocmKey?: string;
}

/**
 * Derives both the effective `/api/route/plan` request payload and a deterministic validity
 * fingerprint from the exact planning parameters (including calibrated consumption and
 * station favorite/avoid rules, while intentionally omitting API credentials and pure note text).
 */
export function buildEffectivePlanRequest(input: PlanRequestInput): {
  payload: RoutePlanRequest | null;
  fingerprint: string;
} {
  const effectiveVehicle: VehicleProfile = planningVehicle(
    input.calibrationHistory,
    input.drivenSegments ?? [],
    input.vehicle,
    input.options.bikeRackMounted,
  ).vehicle;

  const validWaypoints = input.waypoints.filter((w): w is SelectedPlace => Boolean(w));
  const hasIncompleteWaypoints = input.waypoints.includes(null);

  const lockedChargerIds = Array.from(new Set(input.lockedChargerIds)).sort();
  const excludedChargerIds = Array.from(
    new Set([
      ...input.excludedChargerIds,
      ...input.stationNotes.filter((n) => n.rating === 'avoid').map((n) => n.stationId),
    ]),
  ).sort();
  const favoriteChargerIds = Array.from(
    new Set(input.stationNotes.filter((n) => n.rating === 'favorite').map((n) => n.stationId)),
  ).sort();
  const includeAlternatives = validWaypoints.length === 0 && !input.options.roundTrip;
  // Levels of chargers that are no longer fixed belong to an earlier route.
  const chargeTargets = Object.fromEntries(
    lockedChargerIds
      .filter((id) => input.options.chargeTargets?.[id] !== undefined)
      .map((id) => [id, input.options.chargeTargets![id]]),
  );
  const options: TripOptions = {
    ...input.options,
    chargeTargets: Object.keys(chargeTargets).length > 0 ? chargeTargets : undefined,
  };

  // A stay at the destination only matters when the trip goes on from there.
  const destination =
    input.destination && !input.options.roundTrip
      ? { ...input.destination, stay: undefined }
      : input.destination;

  const core = {
    origin: input.origin,
    destination,
    waypoints: hasIncompleteWaypoints ? input.waypoints : validWaypoints,
    vehicle: effectiveVehicle,
    options,
    includeAlternatives,
    lockedChargerIds,
    excludedChargerIds,
    favoriteChargerIds,
  };

  const fingerprint = JSON.stringify(core);

  if (!input.origin || !destination || hasIncompleteWaypoints) {
    return { payload: null, fingerprint };
  }

  const payload: RoutePlanRequest = {
    origin: input.origin,
    destination,
    waypoints: validWaypoints,
    vehicle: effectiveVehicle,
    options,
    tomtomApiKey: input.tomtomKey || undefined,
    econtrolApiKey: input.econtrolKey || undefined,
    ocmApiKey: input.ocmKey || undefined,
    includeAlternatives,
    lockedChargerIds,
    excludedChargerIds,
    favoriteChargerIds,
  };

  return { payload, fingerprint };
}

type Journey = Pick<SavedRoutePlan, 'origin' | 'destination' | 'waypoints' | 'roundTrip'>;

export function sameJourney(a: Journey, b: RoutePlanResponse) {
  const left = [a.origin, ...(a.waypoints ?? []), a.destination];
  const right = [b.origin, ...(b.waypoints ?? []), b.destination];
  return (
    a.roundTrip === b.roundTrip &&
    left.length === right.length &&
    left.every(
      (p, i) =>
        Math.abs(p.lat - right[i].lat) < 0.00001 && Math.abs(p.lng - right[i].lng) < 0.00001,
    )
  );
}

export function selectRoute(plan: RoutePlanResponse, id: string): RoutePlanResponse {
  const { alternatives = [], ...previous } = plan;
  const chosen = alternatives.find((a) => a.id === id);
  if (!chosen) return plan;
  const { id: _id, label: _label, ...next } = chosen;
  return {
    ...next,
    alternatives: alternatives.map((a) =>
      a === chosen ? { ...previous, id, label: 'Vorherige Route' } : a,
    ),
  };
}

/** Charging stops move the line a little, so the same road is not exactly the same geometry. */
const SAME_ROAD_MAX_KM = 3;

/**
 * The server puts its preferred route first. When the driver chose a route before, a new
 * calculation of the same trip shows the route along those roads again.
 */
export function keepChosenRoute(
  previous: RoutePlanResponse | null,
  next: RoutePlanResponse,
): RoutePlanResponse {
  if (!previous?.driverChosen || !sameJourney(previous, next)) return next;
  const alternatives = next.alternatives ?? [];
  const [main, ...others] = deviationsKm(
    previous.geometry,
    [next, ...alternatives].map((route) => route.geometry),
  );
  const best = Math.min(...others);
  // Clearly better than the main route: routes often share most of the way.
  if (best <= SAME_ROAD_MAX_KM && best < main / 2 && main - best > 0.2) {
    const id = alternatives[others.indexOf(best)].id;
    return { ...selectRoute(next, id), driverChosen: true };
  }
  return main <= SAME_ROAD_MAX_KM ? { ...next, driverChosen: true } : next;
}
