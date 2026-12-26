import type { LatLng } from '../../shared/types.js';
import type { RawRouteResult } from '../services/routing.js';
import type { PlanningContext } from './providers.js';

/** A stay at one of the route points; everything behind it is driven later. */
export interface SectionBreak {
  pointIndex: number;
  minutes: number;
}

/** TomTom rejects departures in the past; for a start right now it needs none. */
export function departAtParam(departureMs: number, now = Date.now()): string | undefined {
  return departureMs > now + 60_000
    ? new Date(departureMs).toISOString().replace(/\.\d+Z$/, 'Z')
    : undefined;
}

const BY_QUALITY = ['osrm', 'tomtom', 'google'] as const;

function weakest(a: RawRouteResult['provider'], b: RawRouteResult['provider']) {
  return BY_QUALITY[Math.min(BY_QUALITY.indexOf(a), BY_QUALITY.indexOf(b))];
}

function joinSections(sections: RawRouteResult[]): RawRouteResult {
  const [first, ...rest] = sections;
  return rest.reduce<RawRouteResult>((joined, next) => {
    const offset = joined.sampledPoints.at(-1)?.distanceKm ?? 0;
    return {
      // The route is only as good as its weakest section.
      provider: weakest(joined.provider, next.provider),
      geometry: [...joined.geometry, ...next.geometry.slice(1)],
      sampledPoints: [
        ...joined.sampledPoints,
        ...next.sampledPoints.slice(1).map((p) => ({ ...p, distanceKm: p.distanceKm + offset })),
      ],
      totalDistanceKm: joined.totalDistanceKm + next.totalDistanceKm,
      travelTimeMin: joined.travelTimeMin + next.travelTimeMin,
      trafficDelayMin: joined.trafficDelayMin + next.trafficDelayMin,
      warnings: [...new Set([...joined.warnings, ...next.warnings])],
    };
  }, first);
}

/**
 * Routes through all points. A stay splits the route, so that the traffic behind it belongs to
 * the time when the drive goes on. `chargingMin` is the time spent at chargers per section.
 */
export async function routeWithBreaks(
  points: LatLng[],
  breaks: SectionBreak[],
  context: Pick<
    PlanningContext,
    'req' | 'providers' | 'tomtomApiKey' | 'google' | 'useLiveTraffic' | 'departureMs'
  >,
  chargingMin: number[] = [],
): Promise<RawRouteResult> {
  const { req, providers, tomtomApiKey, google, useLiveTraffic } = context;
  const ends = [...breaks.map((b) => b.pointIndex), points.length - 1];
  const sections: RawRouteResult[] = [];
  let departureMs = context.departureMs;
  let from = 0;
  for (const [i, to] of ends.entries()) {
    const section = await providers.calculateRawRoute(
      points.slice(from, to + 1),
      tomtomApiKey,
      req.options.avoid,
      useLiveTraffic,
      req.options.routeOptimizationGoal === 'scenic',
      departAtParam(departureMs),
      google,
    );
    sections.push(section);
    departureMs +=
      (section.travelTimeMin + (chargingMin[i] ?? 0) + (breaks[i]?.minutes ?? 0)) * 60_000;
    from = to;
  }
  return joinSections(sections);
}
