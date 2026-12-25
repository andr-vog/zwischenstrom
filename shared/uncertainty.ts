import { LEG_ENERGY_SIGMA_REL, Z_P90 } from './physicsConstants.js';
import type { RoutePlanResponse } from './types.js';

export interface SocBand {
  p10: number;
  p90: number;
}

/**
 * 10th–90th percentile range of the arrival SoC.
 *
 * Only the last leg counts: earlier deviations are absorbed at the charging stops, which
 * charge to their target regardless of the arrival SoC. The last leg's energy is assumed to
 * be normally distributed with a relative spread of LEG_ENERGY_SIGMA_REL.
 */
export function arrivalSocBand(
  plan: Pick<RoutePlanResponse, 'summary' | 'chargingStops' | 'stays'>,
  sigmaRel = LEG_ENERGY_SIGMA_REL,
): SocBand | null {
  const arrival = plan.summary.arrivalSocPct;
  const lastStop = [
    ...plan.chargingStops,
    ...(plan.stays ?? []).filter((s) => s.energyAddedKwh > 0),
  ]
    .sort((a, b) => a.distanceFromStartKm - b.distanceFromStartKm)
    .at(-1);
  const legStart = lastStop ? lastStop.departureSocPct : plan.summary.startSocPct;
  const legUse = legStart - arrival;
  if (![arrival, legStart].every(Number.isFinite) || legUse <= 0) return null;
  const spread = Z_P90 * sigmaRel * legUse;
  const clamp = (n: number) => Math.max(0, Math.min(100, n));
  return { p10: clamp(arrival - spread), p90: clamp(arrival + spread) };
}
