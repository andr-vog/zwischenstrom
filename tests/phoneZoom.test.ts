import { describe, expect, it } from 'vitest';
import { phoneZoom } from '../src/lib/phoneZoom';

describe('phone layout while the browser requests the desktop site', () => {
  const phone = { screenWidth: 412, screenHeight: 915, touchPoints: 5 };

  it('enlarges the page when the browser lays it out at desktop width on a phone', () => {
    expect(phoneZoom({ ...phone, innerWidth: 980 })).toBeCloseTo(980 / 412);
  });
  it('leaves a normal phone page alone, also in landscape', () => {
    expect(phoneZoom({ ...phone, innerWidth: 412 })).toBe(1);
    expect(
      phoneZoom({ screenWidth: 915, screenHeight: 412, touchPoints: 5, innerWidth: 915 }),
    ).toBe(1);
  });
  it('leaves tablets and computers alone', () => {
    expect(
      phoneZoom({ screenWidth: 800, screenHeight: 1280, touchPoints: 5, innerWidth: 1280 }),
    ).toBe(1);
    expect(
      phoneZoom({ screenWidth: 1920, screenHeight: 1080, touchPoints: 0, innerWidth: 1900 }),
    ).toBe(1);
  });
  it('ignores missing screen data', () => {
    expect(phoneZoom({ screenWidth: 0, screenHeight: 0, touchPoints: 5, innerWidth: 980 })).toBe(1);
  });
});
