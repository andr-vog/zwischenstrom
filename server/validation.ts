import type { RoutePlanRequest } from '../shared/types.js';

const MAX_WAYPOINTS = 10;
const MAX_CHARGER_ID_LIST = 50;
const MAX_STAY_MIN = 7 * 24 * 60;

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function isLatLng(v: unknown): boolean {
  if (!v || typeof v !== 'object') return false;
  const p = v as { lat?: unknown; lng?: unknown };
  return (
    isFiniteNumber(p.lat) &&
    isFiniteNumber(p.lng) &&
    Math.abs(p.lat) <= 90 &&
    Math.abs(p.lng) <= 180
  );
}

function isStay(place: unknown): boolean {
  const stay = (place as { stay?: Record<string, unknown> }).stay;
  if (stay === undefined) return true;
  if (!stay || typeof stay !== 'object') return false;
  const within = (v: unknown, max: number) => isFiniteNumber(v) && v >= 0 && v <= max;
  return (
    within(stay.minutes, MAX_STAY_MIN) &&
    within(stay.chargePowerKw, 22) &&
    within(stay.chargeToSocPct, 100)
  );
}

function isFastCharge(place: unknown): boolean {
  const wish = (place as { fastCharge?: { network?: unknown; toSocPct?: unknown } }).fastCharge;
  if (wish === undefined) return true;
  if (!wish || typeof wish !== 'object') return false;
  const level = wish.toSocPct;
  return (
    typeof wish.network === 'string' &&
    wish.network.length <= 40 &&
    isFiniteNumber(level) &&
    Number.isInteger(level) &&
    level >= 10 &&
    level <= 100
  );
}

function isStringList(v: unknown): boolean {
  return (
    v === undefined ||
    (Array.isArray(v) && v.length <= MAX_CHARGER_ID_LIST && v.every((x) => typeof x === 'string'))
  );
}

function isChargeTargets(v: unknown): boolean {
  if (v === undefined) return true;
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const levels = Object.values(v);
  return (
    levels.length <= MAX_CHARGER_ID_LIST &&
    levels.every((x) => isFiniteNumber(x) && Number.isInteger(x) && x >= 0 && x <= 100)
  );
}

/**
 * Validates the fields of a route plan request that the physics/optimizer rely on.
 * Bad values here (NaN, out-of-range SoC, huge waypoint lists) would otherwise produce
 * silently wrong plans or very expensive computations. Returns an error message or null.
 */
export function validateRoutePlanRequest(body: unknown): string | null {
  if (!body || typeof body !== 'object') return 'Ungültige Anfrage.';
  const req = body as Partial<RoutePlanRequest>;

  if (!req.origin || !req.destination || !req.vehicle || !req.options) {
    return 'Ungültige Anfrage: Start, Ziel, Fahrzeug und Optionen erforderlich.';
  }
  if (!isLatLng(req.origin) || !isLatLng(req.destination)) {
    return 'Ungültige Koordinaten für Start oder Ziel.';
  }
  if (req.waypoints !== undefined) {
    if (!Array.isArray(req.waypoints) || req.waypoints.length > MAX_WAYPOINTS) {
      return `Maximal ${MAX_WAYPOINTS} Zwischenstopps erlaubt.`;
    }
    if (!req.waypoints.every(isLatLng)) return 'Ungültige Koordinaten bei einem Zwischenstopp.';
  }

  if (![req.destination, ...(req.waypoints ?? [])].every(isStay)) {
    return 'Ungültiger Aufenthalt.';
  }
  if (!(req.waypoints ?? []).every(isFastCharge)) {
    return 'Ungültiges Laden am Zwischenziel.';
  }

  const usable = req.vehicle.batteryUsableKwh;
  if (!isFiniteNumber(usable) || usable <= 0 || usable > 250) {
    return 'Ungültige nutzbare Akkukapazität des Fahrzeugs.';
  }

  const o = req.options;
  for (const [name, value] of [
    ['Start-SoC', o.startSocPct],
    ['Mindest-SoC am Lader', o.minChargerArrivalSocPct],
    ['Mindest-SoC am Ziel', o.minDestinationSocPct],
    ['Max. Ladeziel', o.maxChargeTargetSocPct],
    ['Standard-Ladestand', o.standardChargeTargetSocPct ?? 0],
  ] as const) {
    if (!isFiniteNumber(value) || value < 0 || value > 100) {
      return `Ungültiger Wert für ${name} (0–100 %).`;
    }
  }

  if (o.arrivalTimeIso !== undefined && !Number.isFinite(Date.parse(o.arrivalTimeIso))) {
    return 'Ungültige Ankunftszeit.';
  }

  if (!isChargeTargets(o.chargeTargets)) {
    return 'Ungültiger Ladestand für einen Ladestopp (0–100 %).';
  }

  if (
    !isStringList(req.lockedChargerIds) ||
    !isStringList(req.excludedChargerIds) ||
    !isStringList(req.favoriteChargerIds) ||
    !isStringList(o.preferredOperators)
  ) {
    return 'Ungültige Liste fixierter, favorisierter oder ausgeschlossener Lader.';
  }
  return null;
}
