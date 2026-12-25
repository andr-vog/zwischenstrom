import { matchNetworkId } from '../../shared/networks.js';
import { haversineDistanceM } from '../../shared/physics.js';
import type { ChargerStation } from '../../shared/types.js';
import type { RawRoutePoint } from './routing.js';
import { providerFetch } from '../lib/http.js';
import { projectOntoRoute } from './routeGeometry.js';

const OCM_TIMEOUT_MS = 8000;

interface OcmPoi {
  ID: number;
  AddressInfo?: {
    Title?: string;
    AddressLine1?: string;
    Town?: string;
    Postcode?: string;
    Latitude?: number;
    Longitude?: number;
    AccessComments?: string;
  };
  OperatorInfo?: {
    Title?: string;
  };
  NumberOfPoints?: number;
  GeneralComments?: string;
  Connections?: Array<{
    ConnectionTypeID?: number; // 33 = CCS Type 2, 27 = Tesla Supercharger
    PowerKW?: number;
    Quantity?: number;
    CurrentTypeID?: number; // 30 = DC
  }>;
}

/**
 * Fetches high-power DC chargers along a European corridor from Open Charge Map (OCM v3).
 * Complements TomTom/Overpass across IT, HR, SI, DE, CH, FR with stall counts & comments.
 */
export async function searchOcmAlongRoute(
  routePoints: RawRoutePoint[],
  ocmApiKey?: string,
): Promise<{ stations: ChargerStation[]; warning?: string }> {
  if (!ocmApiKey || routePoints.length < 2) {
    return { stations: [] };
  }

  const totalKm = routePoints[routePoints.length - 1].distanceKm;
  const anchorCount = Math.max(1, Math.min(8, Math.ceil(totalKm / 120)));
  const anchors: RawRoutePoint[] = [];
  for (let i = 0; i < anchorCount; i++) {
    const targetKm = ((i + 0.5) * totalKm) / anchorCount;
    let closest = routePoints[0];
    let bestDiff = Infinity;
    for (const pt of routePoints) {
      const diff = Math.abs(pt.distanceKm - targetKm);
      if (diff < bestDiff) {
        bestDiff = diff;
        closest = pt;
      }
    }
    anchors.push(closest);
  }

  const distanceKm = Math.min(70, Math.max(30, Math.round((totalKm / anchorCount) * 0.6)));
  const found = new Map<number, ChargerStation>();
  let warning: string | undefined;

  await Promise.all(
    anchors.map(async (anchor) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), OCM_TIMEOUT_MS);
      try {
        const params = new URLSearchParams({
          output: 'json',
          latitude: anchor.lat.toFixed(5),
          longitude: anchor.lng.toFixed(5),
          distance: String(distanceKm),
          distanceunit: 'KM',
          connectiontypeid: '33,27',
          minpowerkw: '50',
          maxresults: '60',
          compact: 'true',
          verbose: 'false',
          key: ocmApiKey,
        });
        const res = await providerFetch(
          `https://api.openchargemap.io/v3/poi/?${params.toString()}`,
          {
            provider: 'ocm',
            timeoutMs: 12_000,
            headers: {
              'X-API-Key': ocmApiKey,
              'User-Agent': 'Zwischenstrom/1.0',
            },
            signal: controller.signal,
          },
        );
        if (!res.ok) {
          warning = `Open Charge Map HTTP ${res.status}`;
          return;
        }
        const pois = (await res.json()) as OcmPoi[];
        for (const poi of pois) {
          const lat = poi.AddressInfo?.Latitude;
          const lng = poi.AddressInfo?.Longitude;
          if (typeof lat !== 'number' || typeof lng !== 'number') continue;

          const proj = projectOntoRoute(lat, lng, routePoints);
          if (proj.distanceFromRouteKm > 7.5) continue;

          const dcConns = (poi.Connections ?? []).filter(
            (cn) =>
              cn.ConnectionTypeID === 33 ||
              cn.ConnectionTypeID === 27 ||
              cn.CurrentTypeID === 30 ||
              (cn.PowerKW ?? 0) >= 45,
          );
          const maxPowerKw = dcConns.reduce((acc, cn) => Math.max(acc, cn.PowerKW ?? 0), 0);
          if (maxPowerKw < 45) continue;

          const stallSum = dcConns.reduce((acc, cn) => acc + (cn.Quantity ?? 1), 0);
          const stallCount = Math.max(poi.NumberOfPoints ?? 0, stallSum) || undefined;
          const operator = poi.OperatorInfo?.Title || poi.AddressInfo?.Title || 'CCS Schnelllader';
          const name = poi.AddressInfo?.Title || operator;
          const addr = [
            poi.AddressInfo?.AddressLine1,
            [poi.AddressInfo?.Postcode, poi.AddressInfo?.Town].filter(Boolean).join(' '),
          ]
            .filter(Boolean)
            .join(', ');
          const amenitiesText = [poi.AddressInfo?.AccessComments, poi.GeneralComments]
            .filter(Boolean)
            .join(' • ')
            .slice(0, 180);

          found.set(poi.ID, {
            id: `ocm-${poi.ID}`,
            name,
            operator,
            networkId: matchNetworkId(`${operator} ${name}`),
            lat,
            lng,
            address: addr || undefined,
            maxPowerKw: Math.round(maxPowerKw),
            connectorTypes: ['CCS'],
            stallCount,
            distanceFromRouteKm: proj.distanceFromRouteKm,
            routeKm: proj.routeKm,
            source: 'openchargemap',
            amenitiesText: amenitiesText || undefined,
          });
        }
      } catch {
        // Non-fatal
      } finally {
        clearTimeout(timer);
      }
    }),
  );

  return { stations: Array.from(found.values()), warning };
}

/**
 * Merges OCM stations into an existing list of corridor chargers:
 * enriches nearby (<250m) TomTom/Overpass stations with OCM stall counts & comments,
 * and adds stations missing from TomTom/Overpass.
 */
export function mergeOcmStations(base: ChargerStation[], ocm: ChargerStation[]): ChargerStation[] {
  if (ocm.length === 0) return base;
  const merged = base.map((s) => ({ ...s }));

  for (const o of ocm) {
    const match = merged.find((b) => haversineDistanceM(b, o) < 250);
    if (match) {
      if (o.stallCount && (!match.stallCount || o.stallCount > match.stallCount)) {
        match.stallCount = o.stallCount;
      }
      if (o.maxPowerKw > match.maxPowerKw) {
        match.maxPowerKw = o.maxPowerKw;
      }
      if (o.amenitiesText && !match.amenitiesText) {
        match.amenitiesText = o.amenitiesText;
      }
    } else {
      merged.push(o);
    }
  }

  return merged.sort((a, b) => a.routeKm - b.routeKm);
}
