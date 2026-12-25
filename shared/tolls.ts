import { haversineDistanceM } from './physics.js';
import type { LatLng, TollAdvisory } from './types.js';

interface KnownTollCorridor {
  id: string;
  country: TollAdvisory['country'];
  label: string;
  detail: string;
  kind: TollAdvisory['kind'];
  point: LatLng;
  radiusM: number;
}

const KNOWN_CORRIDORS: KnownTollCorridor[] = [
  {
    id: 'de-warnowtunnel',
    country: 'DE',
    label: 'Warnowtunnel Rostock (Maut)',
    detail: 'Mautpflichtiger Tunnel unter der Warnow.',
    kind: 'section-toll',
    point: { lat: 54.151, lng: 12.101 },
    radiusM: 900,
  },
  {
    id: 'de-herrentunnel',
    country: 'DE',
    label: 'Herrentunnel Lübeck (Maut)',
    detail: 'Mautpflichtiger Tunnel unter der Trave (B75).',
    kind: 'section-toll',
    point: { lat: 53.895, lng: 10.768 },
    radiusM: 900,
  },
  {
    id: 'at-a9-gleinalm',
    country: 'AT',
    label: 'A9 Gleinalmtunnel (Streckenmaut)',
    detail: 'Digitale Streckenmaut ASFINAG — auf der Pyhrnautobahn nördlich von Graz.',
    kind: 'section-toll',
    point: { lat: 47.253, lng: 15.041 },
    radiusM: 9000,
  },
  {
    id: 'at-a9-bosruck',
    country: 'AT',
    label: 'A9 Bosrucktunnel (Streckenmaut)',
    detail: 'Digitale Streckenmaut ASFINAG — zwischen Liezen und Spital am Pyhrn.',
    kind: 'section-toll',
    point: { lat: 47.624, lng: 14.316 },
    radiusM: 8000,
  },
  {
    id: 'at-a10-tauern',
    country: 'AT',
    label: 'A10 Tauern-/Katschbergtunnel',
    detail: 'Digitale Streckenmaut ASFINAG auf der Tauernautobahn.',
    kind: 'section-toll',
    point: { lat: 47.175, lng: 13.471 },
    radiusM: 12000,
  },
  {
    id: 'at-a11-karawanken',
    country: 'AT',
    label: 'A11 Karawankentunnel',
    detail: 'Streckenmaut am Grenzübergang AT ↔ Slowenien.',
    kind: 'section-toll',
    point: { lat: 46.494, lng: 14.018 },
    radiusM: 8000,
  },
  {
    id: 'at-a13-brenner',
    country: 'AT',
    label: 'A13 Brennerautobahn (Streckenmaut)',
    detail: 'ASFINAG Streckenmaut Richtung Italien.',
    kind: 'section-toll',
    point: { lat: 47.115, lng: 11.454 },
    radiusM: 9000,
  },
  {
    id: 'at-s16-arlberg',
    country: 'AT',
    label: 'S16 Arlbergtunnel (Streckenmaut)',
    detail: 'ASFINAG Streckenmaut zwischen Tirol & Vorarlberg.',
    kind: 'section-toll',
    point: { lat: 47.131, lng: 10.221 },
    radiusM: 8000,
  },
  {
    id: 'at-igl-tirol',
    country: 'AT',
    label: 'IG-L 100 Tirol (A12/A13)',
    detail:
      'Mit E-Kennzeichen gilt das Luft-Tempolimit 100 nicht, wo die Ausnahme ausgeschildert ist. Andere Tempolimits gelten weiter.',
    kind: 'igl',
    point: { lat: 47.3, lng: 11.65 },
    radiusM: 28000,
  },
];

/** Rough outlines ([lng, lat]) that stay a few km inside the border with Germany. */
const AUSTRIA: Array<[number, number]> = [
  [9.6, 47.05],
  [9.6, 47.46],
  [9.75, 47.52],
  [10.1, 47.35],
  [10.45, 47.5],
  [10.95, 47.38],
  [11.4, 47.42],
  [12.15, 47.58],
  [12.75, 47.63],
  [12.98, 47.6],
  [13.03, 47.8],
  [12.85, 48.0],
  [13.0, 48.2],
  [13.4, 48.35],
  [13.55, 48.55],
  [13.85, 48.72],
  [15.0, 49.0],
  [16.9, 48.7],
  [17.1, 48.0],
  [16.5, 47.4],
  [16.0, 46.8],
  [14.6, 46.45],
  [13.7, 46.55],
  [12.4, 46.75],
  [11.5, 47.0],
  [10.5, 46.88],
];
const SWITZERLAND: Array<[number, number]> = [
  [6.0, 46.2],
  [7.0, 47.3],
  [7.55, 47.53],
  [8.2, 47.58],
  [8.45, 47.6],
  [8.9, 47.62],
  [9.4, 47.48],
  [9.5, 47.05],
  [10.4, 46.9],
  [10.1, 46.3],
  [9.0, 45.85],
  [7.9, 46.0],
  [7.0, 45.9],
];

function isInside(pt: LatLng, outline: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const [xi, yi] = outline[i];
    const [xj, yj] = outline[j];
    if (yi > pt.lat !== yj > pt.lat && pt.lng < ((xj - xi) * (pt.lat - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * Detects German tunnel tolls, Austrian section tolls and IG-L zones, and EU vignettes/tolls
 * along a planned route geometry ([lng, lat][]).
 */
export function detectTollAdvisories(
  geometry: Array<[number, number]>,
  avoidTolls = false,
): TollAdvisory[] {
  if (geometry.length < 2) return [];
  const step = Math.max(1, Math.floor(geometry.length / 180));
  const sampled: LatLng[] = [];
  for (let i = 0; i < geometry.length; i += step) {
    sampled.push({ lat: geometry[i][1], lng: geometry[i][0] });
  }
  const last = geometry[geometry.length - 1];
  sampled.push({ lat: last[1], lng: last[0] });

  const advisories: TollAdvisory[] = [];
  const addedIds = new Set<string>();

  const add = (a: TollAdvisory) => {
    if (!addedIds.has(a.id)) {
      addedIds.add(a.id);
      advisories.push(a);
    }
  };

  let inAT = false;
  let inSI = false;
  let inIT = false;
  let inCH = false;
  let inHR = false;

  for (const pt of sampled) {
    if (isInside(pt, AUSTRIA)) inAT = true;
    if (pt.lat >= 45.45 && pt.lat < 46.62 && pt.lng >= 13.45 && pt.lng <= 16.55) inSI = true;
    if (
      pt.lat < 46.65 &&
      pt.lng >= 6.8 &&
      pt.lng <= 13.85 &&
      !isInside(pt, SWITZERLAND) &&
      !isInside(pt, AUSTRIA)
    ) {
      inIT = true;
    }
    if (isInside(pt, SWITZERLAND)) inCH = true;
    if (pt.lat < 45.9 && pt.lng > 13.6 && pt.lng <= 19.0) inHR = true;

    for (const corr of KNOWN_CORRIDORS) {
      if (addedIds.has(corr.id)) continue;
      if (avoidTolls && corr.kind === 'section-toll') continue;
      if (haversineDistanceM(pt, corr.point) <= corr.radiusM) {
        add({
          id: corr.id,
          country: corr.country,
          label: corr.label,
          detail: corr.detail,
          kind: corr.kind,
        });
      }
    }
  }

  if (!avoidTolls) {
    if (inAT) {
      add({
        id: 'at-vignette',
        country: 'AT',
        label: 'AT Vignette',
        detail: 'Österreichische Autobahn-Vignette erforderlich (digital oder Klebevignette).',
        kind: 'vignette',
      });
    }
    if (inSI) {
      add({
        id: 'si-evinjeta',
        country: 'SI',
        label: 'SI E-Vinjeta',
        detail:
          'Slowenische digitale E-Vinjeta vor Grenzübertritt online (evinjeta.dars.si) lösen.',
        kind: 'vignette',
      });
    }
    if (inIT) {
      add({
        id: 'it-maut',
        country: 'IT',
        label: 'IT Autobahnmaut',
        detail: 'Streckenabhängige Maut in Italien (Kreditkarte / Telepass an der Mautstelle).',
        kind: 'toll',
      });
    }
    if (inCH) {
      add({
        id: 'ch-vignette',
        country: 'CH',
        label: 'CH E-Vignette',
        detail: 'Schweizer Jahres-Vignette auf Nationalstraßen erforderlich.',
        kind: 'vignette',
      });
    }
    if (inHR) {
      add({
        id: 'hr-maut',
        country: 'HR',
        label: 'HR Autobahnmaut',
        detail: 'Streckenabhängige Maut in Kroatien (HAC — Karte oder ENC).',
        kind: 'toll',
      });
    }
  }

  return advisories;
}
