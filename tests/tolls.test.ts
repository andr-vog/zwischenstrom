import { describe, expect, it } from 'vitest';
import { detectTollAdvisories } from '../shared/tolls.js';

describe('AT / EU Toll, Section-Toll & IG-L Detector', () => {
  it('detects A9 Gleinalm, Bosruck, and AT Vignette on Graz -> Salzburg corridor', () => {
    const geom: Array<[number, number]> = [
      [15.4395, 47.0707], // Graz
      [15.041, 47.253], // Gleinalm
      [14.316, 47.624], // Bosruck
      [13.055, 47.8095], // Salzburg
    ];
    const adv = detectTollAdvisories(geom, false);
    const ids = adv.map((a) => a.id);
    expect(ids).toContain('at-a9-gleinalm');
    expect(ids).toContain('at-a9-bosruck');
    expect(ids).toContain('at-vignette');
  });

  it.each([
    ['Ulm', 9.99, 48.4],
    ['Augsburg', 10.9, 48.37],
    ['München', 11.58, 48.14],
    ['Garmisch', 11.1, 47.49],
    ['Rosenheim', 12.12, 47.86],
    ['Passau', 13.45, 48.57],
    ['Lindau', 9.69, 47.55],
    ['Konstanz', 9.17, 47.66],
    ['Lörrach', 7.66, 47.61],
  ])('shows no toll for a trip from Heilbronn to %s', (_name, lng, lat) => {
    const geom: Array<[number, number]> = [
      [9.22, 49.14],
      [lng, lat],
    ];
    expect(detectTollAdvisories(geom)).toEqual([]);
  });

  it.each([
    ['at-vignette', 11.4, 47.26], // Innsbruck
    ['at-vignette', 13.1, 47.7], // near Salzburg
    ['at-vignette', 9.75, 47.42], // Dornbirn
    ['ch-vignette', 8.54, 47.37], // Zürich
    ['it-maut', 11.35, 46.5], // Bozen
    ['de-warnowtunnel', 12.101, 54.151],
    ['de-herrentunnel', 10.768, 53.895],
  ])('reports %s', (id, lng, lat) => {
    const geom: Array<[number, number]> = [
      [9.22, 49.14],
      [lng, lat],
    ];
    expect(detectTollAdvisories(geom).map((a) => a.id)).toContain(id);
  });

  it('detects SI E-Vinjeta when crossing south into Slovenia', () => {
    const geom: Array<[number, number]> = [
      [15.4395, 47.0707], // Graz
      [15.646, 46.554], // Maribor
      [14.505, 46.056], // Ljubljana
    ];
    const adv = detectTollAdvisories(geom, false);
    expect(adv.some((a) => a.id === 'si-evinjeta')).toBe(true);
  });

  it('omits toll/vignette advisories when avoidTolls is enabled', () => {
    const geom: Array<[number, number]> = [
      [15.4395, 47.0707],
      [15.041, 47.253],
      [13.055, 47.8095],
    ];
    const adv = detectTollAdvisories(geom, true);
    expect(adv.some((a) => a.kind === 'section-toll' || a.kind === 'vignette')).toBe(false);
  });
});
