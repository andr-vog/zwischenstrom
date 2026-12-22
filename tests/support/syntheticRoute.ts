import type { ChargerStation } from '../../shared/types';
import type { RouteSample } from '../../shared/optimizer';

/** Straight synthetic route heading east at 47°N, one sample per `stepKm`. */
export function syntheticSamples(
  km: number,
  opts: { stepKm?: number; speedKmh?: number; tempC?: number } = {},
): RouteSample[] {
  const step = opts.stepKm ?? 2;
  const count = Math.floor(km / step) + 1;
  return Array.from({ length: count }, (_, i) => ({
    lat: 47,
    lng: 15 + (i * step) / 76,
    distanceKm: i * step,
    elevationM: 300 + 80 * Math.sin(i / 7),
    speedKmh: opts.speedKmh ?? 125,
    tempC: opts.tempC ?? 12,
    headwindKmh: 0,
    precipitationMm: 0,
  })) as RouteSample[];
}

/** Fast chargers every `everyKm` along the synthetic route. */
export function syntheticChargers(km: number, everyKm = 40, powerKw = 150): ChargerStation[] {
  const list: ChargerStation[] = [];
  for (let at = everyKm; at < km; at += everyKm) {
    list.push({
      id: `chg-${at}`,
      name: `Lader km ${at}`,
      operator: 'IONITY',
      networkId: 'ionity',
      lat: 47.001,
      lng: 15 + at / 76,
      maxPowerKw: powerKw,
      connectorTypes: ['CCS'],
      stallCount: 4,
      distanceFromRouteKm: 0.2,
      routeKm: at,
      source: 'overpass',
    });
  }
  return list;
}
