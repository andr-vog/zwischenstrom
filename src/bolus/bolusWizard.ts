export interface BolusProfile {
  icrGramsPerUnit: number; // e.g. 10 g/U
  isfMgDlPerUnit: number; // e.g. 45 mg/dL per U
  targetBgMgDl: number; // e.g. 110 mg/dL
  pumpStepUnits: number; // e.g. 0.05 U
  maxBolusUnits: number; // safety cap e.g. 8.0 U
  lowGuardMgDl: number; // block insulin bolus at/below this BG
}

export interface BolusWizardInput {
  carbsGrams: number;
  currentBgMgDl: number;
  iobUnits: number;
  cobGrams: number;
  includeBgCorrection: boolean;
  includeIob: boolean;
  includeCob: boolean;
  manualAdjustUnits?: number;
}

export interface BolusWizardResult {
  carbsBolusUnits: number;
  bgCorrectionUnits: number;
  cobBolusUnits: number;
  iobDeductionUnits: number;
  rawTotalUnits: number;
  recommendedUnits: number;
  cappedByMaxBolus: boolean;
  blockedByHypoGuard: boolean;
  warnings: string[];
}

export function roundToStep(value: number, step: number): number {
  const safeStep = step > 0 ? step : 0.05;
  return Number((Math.round(value / safeStep) * safeStep).toFixed(2));
}

/**
 * Standard AAPS-style Bolus Wizard calculation using ICR, ISF, target BG, IOB, and optional COB.
 */
export function calculateBolusWizard(
  input: BolusWizardInput,
  profile: BolusProfile,
): BolusWizardResult {
  const warnings: string[] = [];
  const icr = Math.max(1, profile.icrGramsPerUnit);
  const isf = Math.max(5, profile.isfMgDlPerUnit);
  const carbs = Math.max(0, input.carbsGrams);
  const iob = Math.max(0, input.iobUnits);
  const cob = Math.max(0, input.cobGrams);

  // Any non-finite input (missing sensor value, broken profile) must block insulin, never pass the guard
  const inputsValid = [
    input.currentBgMgDl,
    input.iobUnits,
    input.carbsGrams,
    input.cobGrams,
    input.manualAdjustUnits ?? 0,
    profile.icrGramsPerUnit,
    profile.isfMgDlPerUnit,
    profile.targetBgMgDl,
    profile.maxBolusUnits,
  ].every(Number.isFinite);
  if (!inputsValid) {
    warnings.push('Ungültige oder fehlende Werte (BZ, IOB oder Profil): kein Bolus-Vorschlag.');
  }
  const blockedByHypoGuard = !inputsValid || input.currentBgMgDl <= profile.lowGuardMgDl;

  const carbsBolusUnits = carbs / icr;
  const bgCorrectionUnits = input.includeBgCorrection
    ? (input.currentBgMgDl - profile.targetBgMgDl) / isf
    : 0;
  const cobBolusUnits = input.includeCob ? cob / icr : 0;
  const iobDeductionUnits = input.includeIob ? -iob : 0;

  const rawTotalUnits =
    carbsBolusUnits +
    bgCorrectionUnits +
    cobBolusUnits +
    iobDeductionUnits +
    (input.manualAdjustUnits ?? 0);

  if (blockedByHypoGuard) {
    if (inputsValid) {
      warnings.push(
        `Hypo-Schutz aktiv (BZ ${Math.round(input.currentBgMgDl)} ≤ ${profile.lowGuardMgDl} mg/dL): Insulin-Bolus gesperrt — nur Kohlenhydrate dokumentieren!`,
      );
    }
    return {
      carbsBolusUnits: Number(carbsBolusUnits.toFixed(2)),
      bgCorrectionUnits: Number(bgCorrectionUnits.toFixed(2)),
      cobBolusUnits: Number(cobBolusUnits.toFixed(2)),
      iobDeductionUnits: Number(iobDeductionUnits.toFixed(2)),
      rawTotalUnits: Number(rawTotalUnits.toFixed(2)),
      recommendedUnits: 0,
      cappedByMaxBolus: false,
      blockedByHypoGuard: true,
      warnings,
    };
  }

  let rounded = Math.max(0, roundToStep(rawTotalUnits, profile.pumpStepUnits));
  let cappedByMaxBolus = false;

  if (rounded > profile.maxBolusUnits) {
    rounded = roundToStep(profile.maxBolusUnits, profile.pumpStepUnits);
    cappedByMaxBolus = true;
    warnings.push(
      `Sicherheitslimit erreicht: Bolus auf Max-Bolus (${profile.maxBolusUnits.toFixed(2)} U) begrenzt.`,
    );
  }

  return {
    carbsBolusUnits: Number(carbsBolusUnits.toFixed(2)),
    bgCorrectionUnits: Number(bgCorrectionUnits.toFixed(2)),
    cobBolusUnits: Number(cobBolusUnits.toFixed(2)),
    iobDeductionUnits: Number(iobDeductionUnits.toFixed(2)),
    rawTotalUnits: Number(rawTotalUnits.toFixed(2)),
    recommendedUnits: rounded,
    cappedByMaxBolus,
    blockedByHypoGuard: false,
    warnings,
  };
}
