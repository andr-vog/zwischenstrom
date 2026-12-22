import { describe, expect, it } from 'vitest';
import { detectTollAdvisories } from '../shared/tolls.js';

describe('AT / EU Toll, Section-Toll & IG-L Detector', () => {
  it('detects A9 Gleinalm, Bosruck, AT Vignette and IG-L Graz on Graz -> Salzburg corridor', () => {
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
    expect(ids).toContain('at-igl-graz');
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
