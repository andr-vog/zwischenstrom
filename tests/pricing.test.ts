import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CHARGING_CARDS,
  evaluateStopPricing,
  evaluateSubscriptionSavings,
} from '../shared/pricing.js';
import type { PlannedChargingStop } from '../shared/types.js';

describe('Charging Card Wallet & E-Control Pricing Engine', () => {
  it('picks cheapest enabled card for IONITY over roaming cards and expensive ad-hoc', () => {
    const res = evaluateStopPricing({
      networkId: 'ionity',
      energyAddedKwh: 30,
      chargeTimeMin: 21,
      adHocPrice: { pricePerKwhEur: 0.79, source: 'e-control' },
      chargingCards: DEFAULT_CHARGING_CARDS,
    });
    expect(res.bestQuote.cardId).toBe('ionity-passport');
    expect(res.adHocQuote?.estimatedCostEur).toBeGreaterThan(res.bestQuote.estimatedCostEur);
  });

  it('accurately evaluates minute-based tariffs using real charge minutes', () => {
    const cardsWithMinute = [
      ...DEFAULT_CHARGING_CARDS,
      {
        id: 'minute-card',
        name: 'Minutentarif',
        enabled: true,
        color: '#fff',
        partnerNetworkIds: ['mer'],
        billingMode: 'minute' as const,
        ownRateEur: 0.45,
      },
    ];
    // 30 kWh in 20 minutes at 0.45 €/min = 9.00 € (effective ~0.28 €/kWh!)
    const res = evaluateStopPricing({
      networkId: 'mer',
      energyAddedKwh: 30,
      chargeTimeMin: 20,
      chargingCards: cardsWithMinute,
    });
    expect(res.bestQuote.cardId).toBe('minute-card');
    expect(res.bestQuote.estimatedCostEur).toBeCloseTo(9.0, 2);
    expect(res.bestQuote.effectiveEurPerKwh).toBeLessThan(0.32);
  });

  it('flags idle-fee warning when session approaches or exceeds card grace period', () => {
    const res = evaluateStopPricing({
      networkId: 'smatrics',
      energyAddedKwh: 35,
      chargeTimeMin: 68, // exceeds 60 min grace period
      chargingCards: DEFAULT_CHARGING_CARDS,
    });
    expect(res.bestQuote.idleFeeWarning).toContain('Blockiergebühr');
  });

  it('recommends a 1-month IONITY subscription when trip savings beat monthly fee', () => {
    const fakeStop = (cost: number, kwh: number): PlannedChargingStop => ({
      station: {
        id: 's1',
        name: 'IONITY Hub',
        operator: 'IONITY',
        networkId: 'ionity',
        lat: 47.5,
        lng: 14.2,
        maxPowerKw: 350,
        connectorTypes: ['CCS'],
        distanceFromRouteKm: 0.2,
        routeKm: 150,
        source: 'tomtom',
      },
      arrivalSocPct: 15,
      departureSocPct: 85,
      energyAddedKwh: kwh,
      chargeTimeMin: 22,
      overheadTimeMin: 3,
      avgChargePowerKw: 95,
      peakChargePowerKw: 125,
      distanceFromStartKm: 150,
      detourKm: 0.4,
      estimatedCostEur: cost,
      priceEurPerKwh: 0.69,
      alternatives: [],
    });

    // Two 35 kWh stops at 0.69 €/kWh (~51.20 €) vs IONITY Power 0.39 €/kWh + 11.99 € (~40.93 €)
    const advice = evaluateSubscriptionSavings([fakeStop(25.6, 35), fakeStop(25.6, 35)]);
    expect(advice.length).toBeGreaterThan(0);
    expect(advice[0].providerName).toContain('IONITY');
    expect(advice[0].netSavingsAfterFeeEur).toBeGreaterThan(5);
  });
});
