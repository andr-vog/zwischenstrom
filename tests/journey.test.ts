import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { syntheticChargers, syntheticSamples } from './support/syntheticRoute';
import { TripSummary } from '../src/components/TripSummary';
import { advanceTrack } from '../shared/tracking';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { roundTripCandidates, visitDistances, itinerary, routeStatus } from '../shared/journey';
import { optimizeChargingStops } from '../shared/optimizer';
import { DEFAULT_VEHICLES } from '../shared/vehicles';
import { DEFAULT_TRIP_OPTIONS as opts } from '../src/lib/storage';
import {
  buildGpx,
  buildGoogleMapsUrl,
  buildShareRouteUrl,
  parseSharedRouteFromUrl,
} from '../src/lib/exportRoute';
import { LatestRequest, sameJourney, selectRoute } from '../src/lib/planning';
import { buildCorridorCacheKey } from '../server/services/kvCache';
import type { RoutePlanResponse } from '../shared/types';

const origin = { lat: 47, lng: 15, label: 'Start' };
const via = { lat: 47, lng: 15.1, label: 'Café, Ost' };
const destination = { lat: 47, lng: 15.2, label: 'Ziel' };
const samples = (km: number) =>
  Array.from({ length: km + 1 }, (_, i) => ({
    lat: 47,
    lng: 15 + i / 80,
    distanceKm: i,
    elevationM: 300,
    speedKmh: 110,
    tempC: 20,
    headwindKmh: 0,
    precipitationMm: 0,
  }));

function journey(km = 30): RoutePlanResponse {
  const result = optimizeChargingStops(samples(km), [], DEFAULT_VEHICLES[0], opts);
  return {
    ...result,
    origin,
    destination,
    roundTrip: false,
    waypoints: [],
    geometry: [
      [15, 47],
      [15.2, 47],
    ],
    corridorChargers: [],
    routingProvider: 'osrm',
    chargerProvider: 'none',
    reroutedThroughChargers: false,
    summary: {
      ...result,
      startSocPct: 90,
      trafficDelayMin: 0,
      avgConsumptionKwh100: 17,
      totalTripTimeMin: result.drivingTimeMin,
    },
    computedAt: new Date().toISOString(),
    weather: {
      source: 'manual',
      avgTempC: 20,
      minTempC: 20,
      maxTempC: 20,
      avgHeadwindKmh: 0,
      maxWindKmh: 0,
      precipitationMm: 0,
    },
  };
}

function loop() {
  const plan = journey();
  const profile = [origin, via, destination, via, origin].map((p, i) => ({
    ...plan.profile[i],
    ...p,
    distanceKm: [0, 8, 19, 32, 49][i],
  }));
  return { ...plan, profile, roundTrip: true, waypoints: [via] };
}

afterEach(() => vi.unstubAllGlobals());

describe('Trip readiness', () => {
  it('accepts short trips without charging', () =>
    expect(routeStatus(journey(), opts)).toBe('ready'));
  it('blocks 500 km with no stations', () =>
    expect(routeStatus(journey(500), opts)).toBe('unreachable'));
  it('checks intermediate energy even after regeneration', () => {
    const plan = journey();
    plan.profile[5].socPct = -0.5;
    expect(routeStatus(plan, opts)).toBe('unreachable');
  });
  it('requires acknowledgement below target', () => {
    const plan = journey();
    plan.summary.arrivalSocPct = 11;
    expect(routeStatus(plan, opts)).toBe('reserve');
  });
  it('blocks missing locked stations', () =>
    expect(routeStatus(journey(), opts, ['missing'])).toBe('incomplete'));
  it('requires valid profile data', () => {
    const plan = journey();
    plan.profile[3].socPct = NaN;
    expect(routeStatus(plan, opts)).toBe('incomplete');
  });
});

describe('Round trips', () => {
  it('keeps both visits and the actual turnaround even on asymmetric routes', () => {
    expect(visitDistances([via, destination, via], loop().profile)).toEqual([8, 19, 32]);
    expect(itinerary(loop()).map((p) => p.km)).toEqual([8, 19, 32]);
  });
  it('includes intermediate visits and escaped names in GPX driving order', () => {
    const plan = loop();
    plan.waypoints = [{ ...via, label: 'A & B' }];
    const gpx = buildGpx(plan);
    expect(gpx.match(/<wpt /g)).toHaveLength(3);
    expect(gpx.match(/A &amp; B/g)).toHaveLength(2);
    expect(gpx).toContain('<name>Ziel</name>');
  });
  it('exports the return stop', () => {
    const url = new URL(buildGoogleMapsUrl(loop()));
    expect(url.searchParams.get('waypoints')).toBe(
      '47.000000,15.100000|47.000000,15.200000|47.000000,15.100000',
    );
  });
  it('starts at the position of the phone when the trip does', () => {
    const plan = loop();
    expect(new URL(buildGoogleMapsUrl(plan)).searchParams.get('origin')).toBe(
      '47.000000,15.000000',
    );
    const here = { ...plan, origin: { ...origin, label: 'Mein Standort' } };
    const url = new URL(buildGoogleMapsUrl(here));
    expect(url.searchParams.has('origin')).toBe(false);
    expect(url.searchParams.get('waypoints')).toContain('47.000000,15.200000');
  });
  it('hands complete addresses to Google Maps and positions otherwise', () => {
    const plan = { ...loop(), roundTrip: false };
    plan.origin = { ...origin, label: 'Zuhause (Musterweg 6)' };
    plan.destination = { ...destination, label: 'Hauptstraße 5, Neustadt' };
    const home = { ...origin, label: 'Zuhause', address: 'Musterweg 6, 12345 Musterstadt' };
    const params = new URL(buildGoogleMapsUrl(plan, [home])).searchParams;
    expect(params.get('origin')).toBe('Musterweg 6, 12345 Musterstadt');
    // Without a postcode the town could be another one of the same name.
    expect(params.get('destination')).toBe('47.000000,15.200000');
    const nextDoor = { ...home, lat: origin.lat + 0.001 };
    expect(new URL(buildGoogleMapsUrl(plan, [nextDoor])).searchParams.get('origin')).toBe(
      '47.000000,15.000000',
    );
  });
  it('leads to a charger at the end of the trip past the planned stops', () => {
    const charger = { label: 'Lader am Ziel', lat: 47.001, lng: 15.201 };
    const plan = { ...loop(), roundTrip: false };
    const params = new URL(buildGoogleMapsUrl(plan, [], charger)).searchParams;
    expect(params.get('destination')).toBe('47.001000,15.201000');
    expect(params.get('waypoints')).toBe('47.000000,15.100000');
    // A round trip ends at home, so the destination stays in as a stop.
    const round = new URL(buildGoogleMapsUrl(loop(), [], charger)).searchParams;
    expect(round.get('waypoints')).toContain('47.000000,15.200000');
  });
  it('retains stops in links without exporting private settings', () => {
    vi.stubGlobal('window', { location: { origin: 'https://example.org', pathname: '/' } });
    const url = new URL(buildShareRouteUrl(loop()));
    expect(parseSharedRouteFromUrl(url.search)).toMatchObject({
      roundTrip: true,
      waypoints: [via],
    });
    expect(url.searchParams.has('options')).toBe(false);
  });
  it('does not silently skip a broken waypoint', () => {
    expect(parseSharedRouteFromUrl('?o=47,15&d=47,16&via=91,15')).toBeNull();
  });
  it('stays on the return leg at overlapping GPS positions', () => {
    const points = loop().profile.map((p) => ({ ...p, km: p.distanceKm }));
    const start = advanceTrack(points, { ...via, time: 0, speedKmh: null, accuracy: 5 });
    const turn = advanceTrack(
      points,
      { ...destination, time: 300000, speedKmh: null, accuracy: 5 },
      start,
    );
    const back = advanceTrack(points, { ...via, time: 600000, speedKmh: null, accuracy: 5 }, turn);
    expect(start?.km).toBe(8);
    expect(back?.km).toBe(32);
    expect(
      advanceTrack(points, { ...origin, time: 900000, speedKmh: null, accuracy: 5 }, back)?.km,
    ).toBe(49);
  });
  it('distinguishes saved trips with different via points and longitudes', () => {
    const saved = { ...loop(), name: 'test', id: '1', savedAt: '' };
    expect(sameJourney(saved, loop())).toBe(true);
    expect(sameJourney(saved, { ...loop(), waypoints: [] })).toBe(false);
    expect(sameJourney(saved, { ...loop(), origin: via })).toBe(false);
  });
});

describe('Replanning', () => {
  it('cancels the older request only', () => {
    const requests = new LatestRequest();
    const first = requests.start();
    const second = requests.start();
    expect(first.aborted).toBe(true);
    expect(second.aborted).toBe(false);
  });
  it('swaps the entire candidate including optional fields and restores the original', () => {
    const plan = journey();
    plan.subscriptionAdvice = [];
    plan.alternatives = [
      { ...journey(), id: 'alt', label: 'Alternative', routingProvider: 'tomtom' },
    ];
    const next = selectRoute(plan, 'alt');
    expect(next.routingProvider).toBe('tomtom');
    expect(next.subscriptionAdvice).toBeUndefined();
    expect(selectRoute(next, 'alt').subscriptionAdvice).toEqual([]);
  });
  it('separates corridors with the same endpoints and midpoint', () => {
    const a = samples(10);
    const b = samples(10);
    b[3].lng += 0.1;
    expect(buildCorridorCacheKey('wx', a)).not.toBe(buildCorridorCacheKey('wx', b));
  });
});

describe('Corridor stations', () => {
  const station = { ...via, id: 'hub', routeKm: 8, distanceFromRouteKm: 0 };
  it('can schedule the same hub again after turning around', () => {
    const choices = roundTripCandidates([station], loop().profile, 19, []);
    expect(choices.map((c) => c.routeKm)).toEqual([8, 32]);
    expect(choices[1].id).toBe('hub');
  });
  it('does not duplicate a mandatory stop', () => {
    expect(roundTripCandidates([station], loop().profile, 19, ['hub'])).toEqual([station]);
  });
});

describe('Navigation actions in rendered results', () => {
  function render(
    status: 'ready' | 'reserve' | 'incomplete' | 'unreachable',
    outdated = false,
    plan = journey(status === 'unreachable' ? 500 : 30),
  ) {
    return renderToStaticMarkup(
      createElement(TripSummary, {
        plan,
        standardChargeTarget: 80,
        onSetDestinationReserve: vi.fn(),
        status,
        outdated,
        minChargerSoc: 12,
        currentCalibrationPct: 0,
        reading: null,
        capacity: 50,
        reviewTrip: false,
        destinationReserve: 15,
        onAdjust: vi.fn(),
        onRetry: vi.fn(),
        onSwapCharger: vi.fn(),
        onExcludeCharger: vi.fn(),
        onSetChargeTarget: vi.fn(),
        onStartLiveDrive: vi.fn(),
      }),
    );
  }
  it.each(['unreachable', 'reserve', 'incomplete'] as const)(
    'blocks start and exports for %s until resolved',
    (status) => {
      const html = render(status);
      expect(html).not.toContain('Fahrt starten');
      expect(html).not.toContain('An Maps');
      expect(html).not.toContain('maps/dir');
      expect(html).not.toContain('GPX herunterladen');
    },
  );
  it('disables previous plans during refresh', () =>
    expect(render('ready', true)).not.toContain('Fahrt starten'));
  it('offers a charge level for every planned stop', () => {
    const long = optimizeChargingStops(
      syntheticSamples(500),
      syntheticChargers(500),
      DEFAULT_VEHICLES[0],
      opts,
    );
    const html = render('ready', false, { ...journey(30), chargingStops: long.chargingStops });
    expect(long.chargingStops.length).toBeGreaterThan(0);
    expect(html.split('Laden bis').length - 1).toBe(long.chargingStops.length);
    expect(html).toContain('Standard (80 %)');
    expect(html).toContain('Ankommen mit mindestens');
    // The last stop charges only what the arrival level needs.
    expect(html.split('Standard (80 %)').length - 1).toBe(long.chargingStops.length - 1);
    expect(html).toContain('Nach Bedarf');
  });
  it('does not show prices or charging cards', () => {
    const long = optimizeChargingStops(
      syntheticSamples(500),
      syntheticChargers(500),
      DEFAULT_VEHICLES[0],
      opts,
    );
    const plan = { ...journey(30), chargingStops: long.chargingStops };
    expect(render('ready', false, plan)).not.toMatch(/Beste Karte|Chargeprice|€/);
  });
  it('offers navigation and export for current, valid plans', () => {
    const html = render('ready');
    expect(html).toContain('Fahrt starten');
    expect(html).toContain('An Maps');
    expect(html).toContain('maps/dir');
  });
});
