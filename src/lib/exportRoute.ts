import { itinerary } from '../../shared/journey';
import type { LatLng, RoutePlanResponse } from '../../shared/types';
import { getLanguage } from './i18n';
import { isSameSpot } from './places';

function buildSortedIntermediateCoords(visits: ReturnType<typeof itinerary>): string[] {
  return visits.map(({ place }) => place.lat.toFixed(6) + ',' + place.lng.toFixed(6));
}

/** A Google Maps directions link takes no more stops on the way. */
export const GOOGLE_MAPS_MAX_WAYPOINTS = 9;

export function fitsGoogleMaps(count: number): boolean {
  return count <= GOOGLE_MAPS_MAX_WAYPOINTS;
}

/**
 * The stops on the way of a Google Maps link. With an end of its own, a round trip stops short of
 * the turning point: that end takes its place and the way back is left out.
 */
export function googleMapsVisits(plan: RoutePlanResponse, ownEnd: boolean) {
  const visits = itinerary(plan);
  if (!ownEnd || !plan.roundTrip) return visits;
  return visits.slice(
    0,
    visits.findIndex((v) => v.stopIndex < 0 && v.place === plan.destination),
  );
}

/** Names the place input gives to the position of the device. */
const DEVICE_POSITION_LABELS = ['Mein Standort', 'My location'];

type KnownPlace = LatLng & { label: string; address?: string };

/** Street, number, postcode and town: only this is sure to lead Maps to the same place. */
const FULL_ADDRESS = /\p{L}[^,]*\s\d+\s*[a-z]?,\s*\d{5}\s+\p{L}/iu;

/**
 * The address of a place if it is complete, else its position. For a bare position Maps shows
 * whatever is closest, for example a restaurant next door.
 */
function forGoogleMaps(place: KnownPlace, known: KnownPlace[]): string {
  const candidates = [
    place.label,
    ...known.filter((k) => isSameSpot(k, place)).flatMap((k) => [k.address ?? '', k.label]),
  ];
  return (
    candidates.find((text) => FULL_ADDRESS.test(text)) ??
    `${place.lat.toFixed(6)},${place.lng.toFixed(6)}`
  );
}

/**
 * Google Maps link with every stop. A trip from the current position leaves the start out: Maps
 * then uses the position of the phone and can start the navigation right away.
 */
export function buildGoogleMapsUrl(
  plan: RoutePlanResponse,
  known: KnownPlace[] = [],
  /** Where the trip ends instead, for example a charger next to the destination. */
  end?: KnownPlace,
): string {
  const origin = forGoogleMaps(plan.origin, known);
  const destination = forGoogleMaps(
    end ?? (plan.roundTrip ? plan.origin : plan.destination),
    known,
  );
  const params = new URLSearchParams({
    api: '1',
    ...(DEVICE_POSITION_LABELS.includes(plan.origin.label) ? {} : { origin }),
    destination,
    travelmode: 'driving',
  });

  const midpoints = buildSortedIntermediateCoords(googleMapsVisits(plan, Boolean(end)));
  if (midpoints.length > 0) {
    params.set('waypoints', midpoints.join('|'));
  }

  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

export function buildAppleMapsUrl(plan: RoutePlanResponse): string {
  const saddr = `${plan.origin.lat.toFixed(6)},${plan.origin.lng.toFixed(6)}`;
  const destPt = plan.roundTrip ? plan.origin : plan.destination;
  const midpoints = buildSortedIntermediateCoords(itinerary(plan));
  const stops = [...midpoints, `${destPt.lat.toFixed(6)},${destPt.lng.toFixed(6)}`];
  const daddr = stops.join('+to:');
  return `https://maps.apple.com/?saddr=${encodeURIComponent(saddr)}&daddr=${daddr}&dirflg=d`;
}

export interface SharedRoutePayload {
  origin: { label: string; lat: number; lng: number };
  destination: { label: string; lat: number; lng: number };
  waypoints: RoutePlanResponse['waypoints'];
  roundTrip?: boolean;
  startSocPct?: number;
  bikeRackMounted?: boolean;
  departureTimeIso?: string;
}

export function buildShareRouteUrl(
  plan: RoutePlanResponse,
  opts?: { startSocPct?: number; bikeRackMounted?: boolean; departureTimeIso?: string },
): string {
  const url = new URL(window.location.origin + window.location.pathname);
  url.searchParams.set(
    'o',
    `${plan.origin.lat.toFixed(5)},${plan.origin.lng.toFixed(5)},${plan.origin.label.slice(0, 40)}`,
  );
  url.searchParams.set(
    'd',
    `${plan.destination.lat.toFixed(5)},${plan.destination.lng.toFixed(5)},${plan.destination.label.slice(0, 40)}`,
  );
  for (const w of plan.waypoints ?? []) {
    url.searchParams.append(
      'via',
      [w.lat.toFixed(6), w.lng.toFixed(6), w.label.slice(0, 80)].join(','),
    );
  }
  if (plan.roundTrip) url.searchParams.set('rt', '1');
  if (typeof opts?.startSocPct === 'number') {
    url.searchParams.set('soc', String(Math.round(opts.startSocPct)));
  }
  if (opts?.bikeRackMounted) url.searchParams.set('bike', '1');
  if (opts?.departureTimeIso) url.searchParams.set('dep', opts.departureTimeIso);
  return url.toString();
}

export function parseSharedRouteFromUrl(search: string): SharedRoutePayload | null {
  const params = new URLSearchParams(search);
  const parsePoint = (raw: string | null) => {
    if (!raw) return null;
    const parts = raw.split(',');
    if (parts.length < 2) return null;
    if (!parts[0].trim() || !parts[1].trim()) return null;
    const lat = Number(parts[0]);
    const lng = Number(parts[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180)
      return null;
    const label = parts.slice(2).join(',').trim() || `${lat.toFixed(3)}, ${lng.toFixed(3)}`;
    return { label, lat, lng };
  };

  const origin = parsePoint(params.get('o'));
  const destination = parsePoint(params.get('d'));
  if (!origin || !destination) return null;

  const waypoints: SharedRoutePayload['waypoints'] = [];
  for (const via of params.getAll('via')) {
    const point = parsePoint(via);
    if (!point || waypoints.length >= 10) return null;
    waypoints.push(point);
  }
  const socRaw = Number(params.get('soc'));
  return {
    origin,
    destination,
    waypoints,
    roundTrip: params.get('rt') === '1',
    startSocPct: Number.isFinite(socRaw) && socRaw >= 10 && socRaw <= 100 ? socRaw : undefined,
    bikeRackMounted: params.get('bike') === '1',
    departureTimeIso: params.get('dep') || undefined,
  };
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildGpx(plan: RoutePlanResponse): string {
  const waypointsXml = itinerary(plan)
    .map(({ place, stopIndex, km }) => {
      const stop = plan.chargingStops[stopIndex];
      const name = stop ? 'Ladestopp ' + (stopIndex + 1) + ': ' + place.label : place.label;
      const description = stop
        ? `${stop.station.operator} (${stop.station.maxPowerKw} kW) • ${Math.round(stop.arrivalSocPct)}% → ${Math.round(stop.departureSocPct)}% (~${Math.round(stop.chargeTimeMin)} min)`
        : 'Zwischenziel bei km ' + km.toFixed(1);
      return `  <wpt lat="${place.lat.toFixed(6)}" lon="${place.lng.toFixed(6)}">
    <name>${escapeXml(name)}</name>
    <desc>${escapeXml(description)}</desc>
  </wpt>`;
    })
    .join('\n');

  const trackPtsXml = plan.geometry
    .map(([lng, lat]) => `      <trkpt lat="${lat.toFixed(6)}" lon="${lng.toFixed(6)}" />`)
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Zwischenstrom" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${escapeXml(`${plan.origin.label} → ${plan.destination.label}`)}</name>
    <time>${plan.computedAt}</time>
  </metadata>
${waypointsXml}
  <trk>
    <name>${escapeXml(`${plan.origin.label} → ${plan.destination.label}`)}</name>
    <trkseg>
${trackPtsXml}
    </trkseg>
  </trk>
</gpx>`;
}

export function downloadGpxFile(plan: RoutePlanResponse): void {
  const blob = new Blob([buildGpx(plan)], { type: 'application/gpx+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download =
    `Zwischenstrom_${plan.origin.label.slice(0, 18)}_${plan.destination.label.slice(0, 18)}.gpx`.replace(
      /[^a-zA-Z0-9äöüÄÖÜß._-]/g,
      '_',
    );
  a.click();
  URL.revokeObjectURL(url);
}

export function formatDuration(minutes: number): string {
  const totalMin = Math.max(0, Math.round(minutes));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (getLanguage() === 'en') {
    if (h === 0) return `${m} min`;
    return `${h}h ${m.toString().padStart(2, '0')}m`;
  }
  if (h === 0) return `${m} Min`;
  return `${h} Std ${m.toString().padStart(2, '0')} Min`;
}
