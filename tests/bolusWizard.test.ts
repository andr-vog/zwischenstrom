import { describe, expect, it } from 'vitest';
import { calculateBolusWizard, type BolusProfile } from '../src/bolus/bolusWizard.js';

const profile: BolusProfile = {
  icrGramsPerUnit: 10,
  isfMgDlPerUnit: 40,
  targetBgMgDl: 110,
  pumpStepUnits: 0.05,
  maxBolusUnits: 8.0,
  lowGuardMgDl: 75,
};

describe('AAPS-style Bolus Wizard Calculator', () => {
  it('computes meal bolus from carbs/ICR, BG correction/ISF, and IOB deduction', () => {
    // 30g / 10 = 3.0 U; (150 - 110) / 40 = +1.0 U; IOB -1.2 U => 2.80 U
    const res = calculateBolusWizard(
      {
        carbsGrams: 30,
        currentBgMgDl: 150,
        iobUnits: 1.2,
        cobGrams: 0,
        includeBgCorrection: true,
        includeIob: true,
        includeCob: false,
      },
      profile,
    );
    expect(res.carbsBolusUnits).toBeCloseTo(3.0, 2);
    expect(res.bgCorrectionUnits).toBeCloseTo(1.0, 2);
    expect(res.iobDeductionUnits).toBeCloseTo(-1.2, 2);
    expect(res.recommendedUnits).toBeCloseTo(2.8, 2);
    expect(res.blockedByHypoGuard).toBe(false);
    expect(res.cappedByMaxBolus).toBe(false);
  });

  it('blocks insulin delivery when BG is at or below hypo guard', () => {
    const res = calculateBolusWizard(
      {
        carbsGrams: 15,
        currentBgMgDl: 70,
        iobUnits: 0.5,
        cobGrams: 0,
        includeBgCorrection: true,
        includeIob: true,
        includeCob: false,
      },
      profile,
    );
    expect(res.blockedByHypoGuard).toBe(true);
    expect(res.recommendedUnits).toBe(0);
    expect(res.warnings.length).toBeGreaterThan(0);
  });

  it('caps bolus at configured maxBolusUnits safety limit', () => {
    const res = calculateBolusWizard(
      {
        carbsGrams: 120,
        currentBgMgDl: 210,
        iobUnits: 0,
        cobGrams: 0,
        includeBgCorrection: true,
        includeIob: true,
        includeCob: false,
      },
      profile,
    );
    expect(res.cappedByMaxBolus).toBe(true);
    expect(res.recommendedUnits).toBe(8.0);
  });

  it('blocks insulin when BG or IOB is missing (NaN) instead of passing the hypo guard', () => {
    const base = {
      carbsGrams: 30,
      currentBgMgDl: 150,
      iobUnits: 0,
      cobGrams: 0,
      includeBgCorrection: true,
      includeIob: true,
      includeCob: false,
    };
    for (const input of [
      { ...base, currentBgMgDl: Number.NaN },
      { ...base, iobUnits: Number.NaN },
    ]) {
      const res = calculateBolusWizard(input, profile);
      expect(res.recommendedUnits).toBe(0);
      expect(res.blockedByHypoGuard).toBe(true);
      expect(res.warnings[0]).toContain('kein Bolus-Vorschlag');
    }
  });
});

describe('shared bolus vectors (also run by the Kotlin unit tests)', async () => {
  const { readFileSync } = await import('node:fs');
  const vectors = JSON.parse(readFileSync('src/bolus/bolus-vectors.json', 'utf8')) as {
    profile: BolusProfile;
    cases: Array<{
      name: string;
      carbsGrams: number;
      currentBgMgDl: number;
      iobUnits: number;
      cobGrams: number;
      expectedUnits: number;
      blocked: boolean;
      capped: boolean;
    }>;
  };
  for (const c of vectors.cases) {
    it(c.name, () => {
      const res = calculateBolusWizard(
        { ...c, includeBgCorrection: true, includeIob: true, includeCob: false },
        vectors.profile,
      );
      expect(res.recommendedUnits).toBeCloseTo(c.expectedUnits, 2);
      expect(res.blockedByHypoGuard).toBe(c.blocked);
      expect(res.cappedByMaxBolus).toBe(c.capped);
    });
  }
});
