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
    id: 'at-a9-gleinalm',
    country: 'AT',
    label: 'A9 Gleinalmtunnel (Streckenmaut)',
    detail:
      'Digitale Streckenmaut ASFINAG (ca. 11,50 € Einzelfahrt) — auf der Pyhrnautobahn nördlich von Graz.',
    kind: 'section-toll',
    point: { lat: 47.253, lng: 15.041 },
    radiusM: 9000,
  },
  {
    id: 'at-a9-bosruck',
    country: 'AT',
    label: 'A9 Bosrucktunnel (Streckenmaut)',
    detail:
      'Digitale Streckenmaut ASFINAG (ca. 7,00 € Einzelfahrt) — zwischen Liezen und Spital am Pyhrn.',
    kind: 'section-toll',
    point: { lat: 47.624, lng: 14.316 },
    radiusM: 8000,
  },
  {
    id: 'at-a10-tauern',
    country: 'AT',
    label: 'A10 Tauern-/Katschbergtunnel',
    detail: 'Digitale Streckenmaut ASFINAG (ca. 14,50 €) auf der Tauernautobahn.',
    kind: 'section-toll',
    point: { lat: 47.175, lng: 13.471 },
    radiusM: 12000,
  },
  {
    id: 'at-a11-karawanken',
    country: 'AT',
    label: 'A11 Karawankentunnel',
    detail: 'Streckenmaut (ca. 8,80 €) am Grenzübergang AT ↔ Slowenien.',
    kind: 'section-toll',
    point: { lat: 46.494, lng: 14.018 },
    radiusM: 8000,
  },
  {
    id: 'at-a13-brenner',
    country: 'AT',
    label: 'A13 Brennerautobahn (Streckenmaut)',
    detail: 'ASFINAG Streckenmaut (ca. 12,00 €) Richtung Italien.',
    kind: 'section-toll',
    point: { lat: 47.115, lng: 11.454 },
    radiusM: 9000,
  },
  {
    id: 'at-s16-arlberg',
    country: 'AT',
    label: 'S16 Arlbergtunnel (Streckenmaut)',
    detail: 'ASFINAG Streckenmaut (ca. 12,50 €) zwischen Tirol & Vorarlberg.',
    kind: 'section-toll',
    point: { lat: 47.131, lng: 10.221 },
    radiusM: 8000,
  },
  {
    id: 'at-igl-graz',
    country: 'AT',
    label: 'IG-L 100 km/h (E-Auto Ausnahme!)',
    detail:
      'Auf A2/A9/A12 gilt oft IG-L 100 — mit grünem österreichischem E-Kennzeichen darfst du regulär 130 km/h fahren!',
    kind: 'igl',
    point: { lat: 47.03, lng: 15.43 },
    radiusM: 22000,
  },
  {
    id: 'at-igl-tirol',
    country: 'AT',
    label: 'IG-L 100 Tirol (A12/A13)',
    detail:
      'Mit grünem AT-E-Kennzeichen gilt die IG-L-Ausnahme (130 km/h statt 100 km/h, wo ausgeschildert).',
    kind: 'igl',
    point: { lat: 47.3, lng: 11.65 },
    radiusM: 28000,
  },
];

/**
 * Detects Austrian section tolls, IG-L zones, and cross-border EU vignettes/tolls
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
    if (pt.lat >= 46.5 && pt.lat <= 49.0 && pt.lng >= 9.6 && pt.lng <= 17.1) inAT = true;
    if (pt.lat >= 45.45 && pt.lat < 46.62 && pt.lng >= 13.45 && pt.lng <= 16.55) inSI = true;
    if (pt.lat < 46.65 && pt.lng >= 6.8 && pt.lng <= 13.85) inIT = true;
    if (pt.lat >= 45.8 && pt.lat <= 47.8 && pt.lng >= 6.0 && pt.lng < 9.55) inCH = true;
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
        detail: 'Schweizer Jahres-Vignette (~44 €) auf Nationalstraßen erforderlich.',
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
