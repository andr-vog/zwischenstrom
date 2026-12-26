/**
 * The speed each road allows, for a route line from another provider. OSRM is asked for the
 * way through points of that line; its speeds are then taken over wherever both run together.
 */
import { haversineDistanceM } from '../../shared/physics.js';
import { providerFetch } from '../lib/http.js';
import { OSRM_FAST_ROAD_KMH, OSRM_SPEED_FACTOR, UNLIMITED_KMH } from './routeShape.js';

type Coord = [number, number]; // [lng, lat]

const VIA_SPACING_KM = 20;
const MAX_VIA_POINTS = 60;
/** Farther apart than this, an OSRM segment belongs to another road. */
const MATCH_DISTANCE_M = 60;
const CELL_DEG = 0.01;

const toPoint = ([lng, lat]: Coord) => ({ lat, lng });

function bearing([lng1, lat1]: Coord, [lng2, lat2]: Coord): number {
  const east = (lng2 - lng1) * Math.cos((lat1 * Math.PI) / 180);
  return Math.round((Math.atan2(east, lat2 - lat1) * 180) / Math.PI + 360) % 360;
}

/** Points along the line, with the direction of travel so OSRM takes the right carriageway. */
function viaPoints(line: Coord[]) {
  const km = [0];
  for (let i = 1; i < line.length; i++) {
    km.push(km[i - 1] + haversineDistanceM(toPoint(line[i - 1]), toPoint(line[i])) / 1000);
  }
  const total = km[km.length - 1];
  const count = Math.min(MAX_VIA_POINTS, Math.max(2, Math.ceil(total / VIA_SPACING_KM) + 1));
  let i = 0;
  return Array.from({ length: count }, (_, n) => {
    const target = (total * n) / (count - 1);
    while (i < line.length - 1 && km[i] < target) i++;
    const at = Math.min(i, line.length - 2);
    return { coord: line[i], bearing: bearing(line[at], line[at + 1]) };
  });
}

/** Distance from a point to a short segment, on a flat earth. */
function distanceToSegmentM(p: Coord, a: Coord, b: Coord): number {
  const mPerLat = 111_320;
  const mPerLng = mPerLat * Math.cos((p[1] * Math.PI) / 180);
  const [ax, ay] = [(a[0] - p[0]) * mPerLng, (a[1] - p[1]) * mPerLat];
  const [dx, dy] = [(b[0] - a[0]) * mPerLng, (b[1] - a[1]) * mPerLat];
  const len = dx * dx + dy * dy;
  const t = len > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}

const cell = (lng: number, lat: number) =>
  `${Math.floor(lng / CELL_DEG)}:${Math.floor(lat / CELL_DEG)}`;

interface Segment {
  a: Coord;
  b: Coord;
  kmh: number;
}

async function osrmSegments(line: Coord[]): Promise<Segment[]> {
  const via = viaPoints(line);
  const coords = via.map((v) => v.coord.map((n) => n.toFixed(6)).join(',')).join(';');
  const bearings = via.map((v) => `${v.bearing},60`).join(';');
  const url = `https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson&annotations=speed&continue_straight=true`;
  const request = (u: string) =>
    providerFetch(u, {
      provider: 'road-speeds',
      timeoutMs: 14000,
      headers: { 'User-Agent': 'Zwischenstrom/1.0' },
    });

  let res = await request(`${url}&bearings=${bearings}`);
  // A point the direction rules out leaves no road at all; then without directions.
  if (res.status === 400) res = await request(url);
  if (!res.ok) throw new Error(`OSRM HTTP ${res.status}`);
  const data = (await res.json()) as {
    routes?: Array<{
      geometry: { coordinates: Coord[] };
      legs: Array<{ annotation?: { speed?: number[] } }>;
    }>;
  };
  const route = data.routes?.[0];
  if (!route) return [];
  const speeds = route.legs.flatMap((leg) => leg.annotation?.speed ?? []);
  const points = route.geometry.coordinates;
  return speeds.slice(0, points.length - 1).map((speed, i) => {
    const kmh = speed * 3.6;
    const driven = kmh >= OSRM_FAST_ROAD_KMH ? kmh / OSRM_SPEED_FACTOR : kmh;
    return { a: points[i], b: points[i + 1], kmh: Math.max(20, Math.min(UNLIMITED_KMH, driven)) };
  });
}

/**
 * Speed per point of the line, meaning the way from the point before. Points without a road
 * found stay empty. Null when the service does not answer.
 */
export async function roadSpeeds(line: Coord[]): Promise<Array<number | undefined> | null> {
  let segments: Segment[];
  try {
    segments = await osrmSegments(line);
  } catch {
    return null;
  }
  if (segments.length === 0) return null;

  const grid = new Map<string, Segment[]>();
  for (const segment of segments) {
    const { a, b } = segment;
    const steps = Math.ceil(
      Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) / (CELL_DEG / 2),
    );
    const cells = new Set<string>();
    for (let s = 0; s <= steps; s++) {
      const t = steps ? s / steps : 0;
      cells.add(cell(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t));
    }
    for (const key of cells) {
      const list = grid.get(key);
      if (list) list.push(segment);
      else grid.set(key, [segment]);
    }
  }

  return line.map((end, i) => {
    const start = line[Math.max(0, i - 1)];
    const mid: Coord = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
    let best = MATCH_DISTANCE_M;
    let kmh: number | undefined;
    for (const dx of [-CELL_DEG, 0, CELL_DEG]) {
      for (const dy of [-CELL_DEG, 0, CELL_DEG]) {
        for (const s of grid.get(cell(mid[0] + dx, mid[1] + dy)) ?? []) {
          const d = distanceToSegmentM(mid, s.a, s.b);
          if (d < best) {
            best = d;
            kmh = s.kmh;
          }
        }
      }
    }
    return kmh;
  });
}
