import { describe, expect, it } from 'vitest';
import {
  AUTO_REPLAN_OFF_ROUTE_COOLDOWN_MS,
  AUTO_REPLAN_SOC_COOLDOWN_MS,
  AUTO_REPLAN_SURPLUS_COOLDOWN_MS,
  evaluateDynamicReplan,
  evaluateLiveChargingSession,
  projectArrivalSocPct,
  type DynamicDriveInput,
} from '../shared/dynamicDrive.js';
import type { ChargerStation, PlannedChargingStop, RoutePlanResponse } from '../shared/types.js';
import { DEFAULT_VEHICLES } from '../shared/vehicles.js';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage.js';

const altStation: ChargerStation = {
  id: 'alt-smatrics',
  name: 'SMATRICS Rottenmann',
  operator: 'SMATRICS',
  networkId: 'smatrics',
  lat: 47.52,
  lng: 14.35,
  maxPowerKw: 150,
  connectorTypes: ['CCS'],
  distanceFromRouteKm: 0.4,
  routeKm: 105,
  source: 'tomtom',
};

const plannedStop: PlannedChargingStop = {
  station: {
    id: 'st-ionity',
    name: 'IONITY Liezen',
    operator: 'IONITY',
    networkId: 'ionity',
    lat: 47.56,
    lng: 14.24,
    maxPowerKw: 350,
    connectorTypes: ['CCS'],
    distanceFromRouteKm: 0.2,
    routeKm: 100,
    source: 'tomtom',
  },
  arrivalSocPct: 16,
  departureSocPct: 76,
  energyAddedKwh: 30,
  chargeTimeMin: 21,
  overheadTimeMin: 3,
  avgChargePowerKw: 90,
  peakChargePowerKw: 135,
  distanceFromStartKm: 100,
  detourKm: 0.4,
  estimatedCostEur: 14.7,
  priceEurPerKwh: 0.49,
  alternatives: [{ ...altStation, offsetKm: 5, arrivalSocPct: 12 }],
};

const baseInput: DynamicDriveInput = {
  nowMs: 1_000_000,
  lastReplanMs: 0,
  autoReplanEnabled: true,
  pending: false,
  hasGps: true,
  offRoute: false,
  remainingKm: 180,
  actualSocPct: 60,
  expectedSocPct: 60,
  isCharging: false,
  nextStop: plannedStop,
  kmToNextStop: 45,
  nextStopFull: false,
  planArrivalSocPct: 22,
  hasPlannedStops: true,
  minChargerArrivalSocPct: 12,
  minDestinationSocPct: 15,
};

describe('Dynamic charging stop replanning engine', () => {
  it('stays idle when SoC tracks plan and next charger has free stalls', () => {
    expect(evaluateDynamicReplan(baseInput)).toEqual({ action: 'none' });
  });

  it('auto-replans when actual SoC drops >= 5% below plan and enforces cooldown', () => {
    const decision = evaluateDynamicReplan({ ...baseInput, actualSocPct: 54, expectedSocPct: 60 });
    expect(decision.action).toBe('auto_replan');
    if (decision.action === 'auto_replan') {
      expect(decision.reason).toBe('soc_low');
    }

    // Within cooldown window -> suppressed
    const cooledDown = evaluateDynamicReplan({
      ...baseInput,
      actualSocPct: 54,
      expectedSocPct: 60,
      lastReplanMs: baseInput.nowMs - AUTO_REPLAN_SOC_COOLDOWN_MS + 1000,
    });
    expect(cooledDown).toEqual({ action: 'none' });
  });

  it('auto-replans to shorten or drop a stop when actual SoC has >= +7% surplus', () => {
    const decision = evaluateDynamicReplan({ ...baseInput, actualSocPct: 68, expectedSocPct: 60 });
    expect(decision.action).toBe('auto_replan');
    if (decision.action === 'auto_replan') {
      expect(decision.reason).toBe('soc_surplus');
    }

    // Suppressed during surplus cooldown
    const inCooldown = evaluateDynamicReplan({
      ...baseInput,
      actualSocPct: 68,
      expectedSocPct: 60,
      lastReplanMs: baseInput.nowMs - AUTO_REPLAN_SURPLUS_COOLDOWN_MS + 5000,
    });
    expect(inCooldown).toEqual({ action: 'none' });
  });

  it('auto-replans on off-route even with shorter cooldown, but never while charging or near destination', () => {
    const offRoute = evaluateDynamicReplan({
      ...baseInput,
      offRoute: true,
      lastReplanMs: baseInput.nowMs - AUTO_REPLAN_OFF_ROUTE_COOLDOWN_MS,
    });
    expect(offRoute.action).toBe('auto_replan');
    if (offRoute.action === 'auto_replan') expect(offRoute.reason).toBe('off_route');

    expect(evaluateDynamicReplan({ ...baseInput, offRoute: true, isCharging: true })).toEqual({
      action: 'none',
    });
    expect(evaluateDynamicReplan({ ...baseInput, offRoute: true, remainingKm: 1.5 })).toEqual({
      action: 'none',
    });
  });

  it('proactively suggests 1-tap swap when next stop within 60 km has 0 free stalls', () => {
    const decision = evaluateDynamicReplan({
      ...baseInput,
      autoReplanEnabled: false,
      nextStopFull: true,
      kmToNextStop: 32,
    });
    expect(decision.action).toBe('suggest_swap');
    if (decision.action === 'suggest_swap') {
      expect(decision.fromStationId).toBe('st-ionity');
      expect(decision.toStation.id).toBe('alt-smatrics');
    }
  });

  it('projects arrival SoC using live delta clamped to 0..100', () => {
    expect(projectArrivalSocPct(16, 54, 60)).toBe(10);
    expect(projectArrivalSocPct(16, 66, 60)).toBe(22);
    expect(projectArrivalSocPct(5, 40, 60)).toBe(0);
  });
});

describe('Live charging session assistant', () => {
  const plan = {
    chargingStops: [plannedStop],
    weather: { avgTempC: 10 },
  } as unknown as RoutePlanResponse;

  it('returns null when vehicle is not charging', () => {
    expect(
      evaluateLiveChargingSession({
        reading: {
          socPct: 40,
          isCharging: false,
          updatedAt: new Date().toISOString(),
          source: 'WiCAN',
        },
        plan,
        currentRouteKm: 100,
        vehicle: DEFAULT_VEHICLES[0],
        options: DEFAULT_TRIP_OPTIONS,
      }),
    ).toBeNull();
  });

  it('computes live remaining time, energy, and slow-charger warning while charging', () => {
    const status = evaluateLiveChargingSession({
      reading: {
        socPct: 42,
        isCharging: true,
        chargingPowerKw: 38,
        batteryTempC: 18,
        updatedAt: new Date().toISOString(),
        source: 'WiCAN',
      },
      plan,
      currentRouteKm: 100,
      vehicle: DEFAULT_VEHICLES[0],
      options: DEFAULT_TRIP_OPTIONS,
    });
    expect(status).not.toBeNull();
    expect(status!.targetSocPct).toBe(76);
    expect(status!.remainingSocPct).toBe(34);
    expect(status!.readyToContinue).toBe(false);
    expect(status!.estimatedRemainingMin).toBeGreaterThan(20);
    expect(status!.slowChargerWarning).toContain('38 kW');
  });

  it('signals readyToContinue when target departure SoC is reached', () => {
    const status = evaluateLiveChargingSession({
      reading: {
        socPct: 76,
        isCharging: true,
        chargingPowerKw: 62,
        updatedAt: new Date().toISOString(),
        source: 'WiCAN',
      },
      plan,
      currentRouteKm: 100,
      vehicle: DEFAULT_VEHICLES[0],
      options: DEFAULT_TRIP_OPTIONS,
    });
    expect(status?.readyToContinue).toBe(true);
    expect(status?.estimatedRemainingMin).toBe(0);
    expect(status?.progressPct).toBe(100);
  });
});
