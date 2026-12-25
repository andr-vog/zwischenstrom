import { describe, expect, it } from 'vitest';
import {
  optimizeChargingStops,
  replanStopsOnRoute,
  type RouteSample,
} from '../shared/optimizer.js';
import {
  calculateHeadwindKmh,
  calculateHvacAndAuxKw,
  calculateSegmentEnergy,
  simulateChargingSession,
} from '../shared/physics.js';
import type { ChargerStation, TripOptions } from '../shared/types.js';
import {
  DEFAULT_FALLBACK_PRICE_EUR,
  DEFAULT_NETWORK_PREFERENCES,
  DEFAULT_NETWORK_PRICES_EUR,
} from '../shared/networks.js';
import { DEFAULT_CHARGING_CARDS } from '../shared/pricing.js';
import { DEFAULT_VEHICLES } from '../shared/vehicles.js';

const id3NeoLife = DEFAULT_VEHICLES[0];

const baseOptions: TripOptions = {
  startSocPct: 90,
  minChargerArrivalSocPct: 12,
  minDestinationSocPct: 20,
  maxChargeTargetSocPct: 100,
  chargeStopStrategy: 'optimal',
  avoid: {
    tolls: false,
    highways: false,
    ferriesAndCarTrains: false,
    borders: false,
  },
  useLiveTraffic: true,
  allowSpeedAdjustment: false,
  minChargerStalls: 1,
  amenities: {
    restroom: false,
    trailerFriendly: false,
    dogFriendly: false,
    familyFriendly: false,
  },
  weatherMode: 'manual',
  maxHighwaySpeedKmh: 130,
  speedAdjustmentPct: 100,
  bikeRackMounted: false,
  extraWeightKg: 85,
  useLiveWeather: false,
  roundTrip: false,
  manualTempC: 18,
  manualWindKmh: 0,
  manualHeadwindMode: 'calm',
  minChargerPowerKw: 100,
  networkPreferences: { ...DEFAULT_NETWORK_PREFERENCES },
  networkPricesEurPerKwh: { ...DEFAULT_NETWORK_PRICES_EUR },
  chargingCards: DEFAULT_CHARGING_CARDS,
  defaultFallbackPriceEurPerKwh: DEFAULT_FALLBACK_PRICE_EUR,
  preferSingleFastStops: true,
  batteryPreconditioning: true,
};

describe('VW ID.3 Neo Life (50 kWh LFP) Physics Engine', () => {
  it('computes realistic highway consumption at 110 km/h and 130 km/h', () => {
    const seg110 = calculateSegmentEnergy(
      {
        distanceM: 100_000,
        elevationDeltaM: 0,
        avgElevationM: 250,
        speedKmh: 110,
        tempC: 18,
        headwindKmh: 0,
        precipitationMm: 0,
      },
      id3NeoLife,
      baseOptions,
    );

    const seg130 = calculateSegmentEnergy(
      {
        distanceM: 100_000,
        elevationDeltaM: 0,
        avgElevationM: 250,
        speedKmh: 130,
        tempC: 18,
        headwindKmh: 0,
        precipitationMm: 0,
      },
      id3NeoLife,
      baseOptions,
    );

    expect(seg110.totalKwh).toBeGreaterThan(14);
    expect(seg110.totalKwh).toBeLessThan(18.5);
    expect(seg130.totalKwh).toBeGreaterThan(seg110.totalKwh + 2.5);
    expect(seg130.totalKwh).toBeLessThan(24);
  });

  it('accounts for heat pump savings in cold weather vs PTC', () => {
    const heatPumpKw = calculateHvacAndAuxKw(-5, true);
    const ptcKw = calculateHvacAndAuxKw(-5, false);
    expect(heatPumpKw).toBeLessThan(ptcKw * 0.65);
  });

  it('increases consumption significantly with bike rack mounted and headwind', () => {
    const calm = calculateSegmentEnergy(
      {
        distanceM: 100_000,
        elevationDeltaM: 0,
        avgElevationM: 300,
        speedKmh: 120,
        tempC: 15,
        headwindKmh: 0,
        precipitationMm: 0,
      },
      id3NeoLife,
      baseOptions,
    );

    const withBikeAndWind = calculateSegmentEnergy(
      {
        distanceM: 100_000,
        elevationDeltaM: 0,
        avgElevationM: 300,
        speedKmh: 120,
        tempC: 15,
        headwindKmh: 25,
        precipitationMm: 0,
      },
      id3NeoLife,
      { ...baseOptions, bikeRackMounted: true },
    );

    expect(withBikeAndWind.totalKwh).toBeGreaterThan(calm.totalKwh * 1.35);
    expect(withBikeAndWind.windImpactKwh).toBeGreaterThan(2);
  });

  it('calculates headwind and tailwind vectors accurately', () => {
    // Traveling North (0°), wind blowing FROM North (0°) => full headwind
    expect(calculateHeadwindKmh(0, 30, 0)).toBeCloseTo(30, 3);
    // Traveling East (90°), wind blowing FROM West (270°) => full tailwind
    expect(calculateHeadwindKmh(90, 30, 270)).toBeCloseTo(-30, 3);
    // Crosswind (90° diff) => 0 headwind
    expect(calculateHeadwindKmh(0, 30, 90)).toBeCloseTo(0, 3);
  });

  it('simulates ID.3 50 kWh LFP 10-80% DC charge in ~23-27 minutes', () => {
    const sim = simulateChargingSession(id3NeoLife, 10, 80, 150, 18, true);
    expect(sim.energyAddedKwh).toBeCloseTo(35, 1);
    expect(sim.chargeTimeMin).toBeGreaterThan(21);
    expect(sim.chargeTimeMin).toBeLessThan(28);
    expect(sim.avgPowerKw).toBeGreaterThan(85);
  });
});

describe('Charging Stop Optimizer', () => {
  it('plans optimal charging stop(s) on a 430 km Wien -> München highway trip', () => {
    const samples: RouteSample[] = Array.from({ length: 44 }, (_, i) => ({
      lat: 48.2 - i * 0.002,
      lng: 16.37 - i * 0.11,
      distanceKm: i * 10,
      elevationM: 200 + Math.sin(i / 6) * 220,
      speedKmh: 125,
      tempC: 8,
      headwindKmh: 10,
      precipitationMm: 0,
    }));

    const chargers: ChargerStation[] = [
      {
        id: 'st-valentin-ionity',
        name: 'IONITY St. Valentin',
        operator: 'IONITY',
        networkId: 'ionity',
        lat: 48.17,
        lng: 14.53,
        maxPowerKw: 350,
        connectorTypes: ['CCS'],
        stallCount: 6,
        distanceFromRouteKm: 0.4,
        routeKm: 165,
        source: 'tomtom',
        availability: { total: 6, available: 5, occupied: 1, outOfService: 0, unknown: 0 },
      },
      {
        id: 'mondsee-smatrics',
        name: 'SMATRICS Mondsee',
        operator: 'SMATRICS',
        networkId: 'smatrics',
        lat: 47.86,
        lng: 13.35,
        maxPowerKw: 150,
        connectorTypes: ['CCS'],
        stallCount: 4,
        distanceFromRouteKm: 0.6,
        routeKm: 260,
        source: 'tomtom',
      },
      {
        id: 'walserberg-ionity',
        name: 'IONITY Salzburg Walserberg',
        operator: 'IONITY',
        networkId: 'ionity',
        lat: 47.78,
        lng: 12.93,
        maxPowerKw: 350,
        connectorTypes: ['CCS'],
        stallCount: 6,
        distanceFromRouteKm: 0.3,
        routeKm: 305,
        source: 'tomtom',
      },
      {
        id: 'irschenberg-ionity',
        name: 'IONITY Irschenberg',
        operator: 'IONITY',
        networkId: 'ionity',
        lat: 47.83,
        lng: 11.91,
        maxPowerKw: 350,
        connectorTypes: ['CCS'],
        stallCount: 8,
        distanceFromRouteKm: 0.3,
        routeKm: 375,
        source: 'tomtom',
      },
    ];

    const result = optimizeChargingStops(samples, chargers, id3NeoLife, baseOptions);
    expect(result.reachableWithoutCharging).toBe(false);
    expect(result.chargingStops.length).toBeGreaterThanOrEqual(1);
    expect(result.chargingStops.length).toBeLessThanOrEqual(2);
    expect(result.arrivalSocPct).toBeGreaterThanOrEqual(baseOptions.minDestinationSocPct - 2);
    expect(result.chargingStops[0].chargeTimeMin).toBeGreaterThan(10);
    expect(result.estimatedChargingCostEur).toBeGreaterThan(10);
    expect(result.chargingStops[0].estimatedCostEur).toBeGreaterThan(5);
  });

  it('DP optimizer in cheapest mode prefers a significantly cheaper station over an expensive nearby hub', () => {
    const samples = Array.from({ length: 61 }, (_, i) => ({
      lat: 47.07 + i * 0.015,
      lng: 15.43 - i * 0.03,
      distanceKm: i * 5, // 300 km
      elevationM: 380,
      speedKmh: 125,
      tempC: 14,
      headwindKmh: 0,
      precipitationMm: 0,
    }));

    const chargers: ChargerStation[] = [
      {
        id: 'expensive-hub',
        name: 'Expensive Highway Hub',
        operator: 'Ionity',
        networkId: 'ionity',
        lat: 47.5,
        lng: 14.5,
        maxPowerKw: 350,
        connectorTypes: ['CCS'],
        stallCount: 8,
        distanceFromRouteKm: 0.2,
        routeKm: 150,
        source: 'tomtom',
        adHocPrice: { pricePerKwhEur: 0.79, source: 'e-control' },
      },
      {
        id: 'cheap-hub',
        name: 'Günstiger E-Control Lader',
        operator: 'ÖAMTC',
        networkId: 'pfalzwerke',
        lat: 47.52,
        lng: 14.48,
        maxPowerKw: 150,
        connectorTypes: ['CCS'],
        stallCount: 4,
        distanceFromRouteKm: 0.8,
        routeKm: 155,
        source: 'tomtom',
        adHocPrice: { pricePerKwhEur: 0.35, source: 'e-control' },
      },
    ];

    const cheapOpts = {
      ...baseOptions,
      routeOptimizationGoal: 'cheapest' as const,
      networkPreferences: { ionity: 'neutral' as const, pfalzwerke: 'neutral' as const },
      chargingCards: [],
      networkPricesEurPerKwh: { ionity: 0.79, pfalzwerke: 0.35 },
    };

    const res = optimizeChargingStops(samples, chargers, id3NeoLife, cheapOpts);
    expect(res.chargingStops.length).toBe(1);
    expect(res.chargingStops[0].station.id).toBe('cheap-hub');
  });
});

describe('Re-planning stops on the real re-routed geometry', () => {
  const pointAt = (i: number) => ({ lat: 48.2 - i * 0.002, lng: 16.37 - i * 0.11 });
  const buildSamples = (kmPerStep: number): RouteSample[] =>
    Array.from({ length: 31 }, (_, i) => ({
      ...pointAt(i),
      distanceKm: i * kmPerStep,
      elevationM: 250,
      speedKmh: 125,
      tempC: 15,
      headwindKmh: 0,
      precipitationMm: 0,
    }));

  const charger: ChargerStation = {
    id: 'mid-hub',
    name: 'Mid Hub',
    operator: 'IONITY',
    networkId: 'ionity',
    ...pointAt(15),
    maxPowerKw: 150,
    connectorTypes: ['CCS'],
    stallCount: 6,
    distanceFromRouteKm: 0.5,
    routeKm: 150,
    source: 'overpass',
  };

  const opts = { ...baseOptions, startSocPct: 90, maxChargeTargetSocPct: 100 };

  it('recomputes a lower arrival SoC and raises the charge target when the real road is longer', () => {
    const base = optimizeChargingStops(buildSamples(10), [charger], id3NeoLife, opts);
    expect(base.chargingStops.length).toBe(1);
    const planned = base.chargingStops[0];

    // Real route is 15 % longer than the corridor estimate
    const real = replanStopsOnRoute(buildSamples(11.5), base.chargingStops, id3NeoLife, opts);
    const stop = real.chargingStops[0];

    expect(stop.station.id).toBe('mid-hub');
    expect(stop.distanceFromStartKm).toBeCloseTo(172.5, 0);
    expect(stop.arrivalSocPct).toBeLessThan(planned.arrivalSocPct - 3);
    expect(stop.departureSocPct).toBeGreaterThanOrEqual(planned.departureSocPct);
    expect(real.arrivalSocPct).toBeGreaterThanOrEqual(opts.minDestinationSocPct - 0.5);
    expect(real.totalDistanceKm).toBeCloseTo(345, 0);
  });

  it('warns when the charge limit cannot cover the longer real leg', () => {
    const base = optimizeChargingStops(buildSamples(10), [charger], id3NeoLife, opts);
    expect(base.chargingStops.length).toBe(1);
    const limited = { ...opts, maxChargeTargetSocPct: 60 };
    const real = replanStopsOnRoute(buildSamples(14), base.chargingStops, id3NeoLife, limited);
    expect(real.warnings.some((w) => w.includes('erreichst du das Ziel'))).toBe(true);
  });

  it('deducts LFP winter preconditioning energy from charger arrival SoC and total energy', () => {
    const winterSamples: RouteSample[] = Array.from({ length: 31 }, (_, i) => ({
      ...pointAt(i),
      distanceKm: i * 10,
      elevationM: 250,
      speedKmh: 120,
      tempC: -2,
      headwindKmh: 0,
      precipitationMm: 0,
    }));

    const winterWithPreheat = optimizeChargingStops(winterSamples, [charger], id3NeoLife, {
      ...opts,
      batteryPreconditioning: true,
    });
    const winterNoPreheat = optimizeChargingStops(winterSamples, [charger], id3NeoLife, {
      ...opts,
      batteryPreconditioning: false,
    });

    expect(winterWithPreheat.chargingStops.length).toBe(1);
    expect(winterNoPreheat.chargingStops.length).toBe(1);

    const preheatStop = winterWithPreheat.chargingStops[0];
    const coldStop = winterNoPreheat.chargingStops[0];
    expect(preheatStop.preconditioningEnergyKwh).toBeGreaterThan(1.0);
    expect(coldStop.preconditioningEnergyKwh).toBeUndefined();

    const expectedSocDrop =
      ((preheatStop.preconditioningEnergyKwh ?? 0) / id3NeoLife.batteryUsableKwh) * 100;
    expect(coldStop.arrivalSocPct - preheatStop.arrivalSocPct).toBeCloseTo(expectedSocDrop, 0);
    expect(winterWithPreheat.totalEnergyConsumedKwh).toBeGreaterThan(
      winterNoPreheat.totalEnergyConsumedKwh + 1.0,
    );
    // Warmed battery should still charge faster than cold unwarmed LFP
    expect(preheatStop.chargeTimeMin).toBeLessThan(coldStop.chargeTimeMin);

    // Replan on real geometry should also deduct preconditioning energy consistently
    const replanned = replanStopsOnRoute(
      winterSamples,
      winterWithPreheat.chargingStops,
      id3NeoLife,
      { ...opts, batteryPreconditioning: true },
    );
    expect(replanned.chargingStops[0].preconditioningEnergyKwh).toBeCloseTo(
      preheatStop.preconditioningEnergyKwh ?? 0,
      1,
    );
    expect(replanned.totalEnergyConsumedKwh).toBeGreaterThan(
      winterNoPreheat.totalEnergyConsumedKwh + 0.5,
    );
  });
});
