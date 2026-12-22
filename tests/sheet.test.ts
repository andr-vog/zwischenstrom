import { describe, expect, it } from 'vitest';
import { settleLevel } from '../src/lib/useSheet';

describe('#21: bottom sheet settles by position and flick speed', () => {
  const snaps = [76, 400, 740];
  it('snaps to the nearest level after a slow drag', () => {
    expect(settleLevel({ level: 1, heightPx: 650, velocityPxPerMs: 0.1, snaps })).toBe(2);
    expect(settleLevel({ level: 1, heightPx: 150, velocityPxPerMs: -0.1, snaps })).toBe(0);
    expect(settleLevel({ level: 1, heightPx: 420, velocityPxPerMs: 0, snaps })).toBe(1);
  });
  it('moves one level in the flick direction', () => {
    expect(settleLevel({ level: 1, heightPx: 420, velocityPxPerMs: 0.9, snaps })).toBe(2);
    expect(settleLevel({ level: 1, heightPx: 420, velocityPxPerMs: -0.9, snaps })).toBe(0);
    expect(settleLevel({ level: 2, heightPx: 740, velocityPxPerMs: 2, snaps })).toBe(2);
  });
});
