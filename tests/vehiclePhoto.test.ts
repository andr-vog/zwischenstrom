import { describe, expect, it } from 'vitest';
import { opaqueBounds, removeBackground } from '../src/lib/vehiclePhoto';

/** w × h RGBA image, white, with a grey "car" rectangle and a white "headlight" inside it. */
function image(w: number, h: number) {
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  const paint = (x0: number, y0: number, x1: number, y1: number, v: number) => {
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        const i = (y * w + x) * 4;
        data[i] = data[i + 1] = data[i + 2] = v;
      }
  };
  paint(10, 8, 50, 22, 120);
  paint(14, 12, 18, 14, 255); // light paint inside the car is enclosed, not background
  return data;
}

describe('vehicle photo cut-out', () => {
  it('clears a plain white background but keeps white parts inside the car', () => {
    const data = image(60, 30);
    expect(removeBackground(data, 60, 30)).toBe(true);
    expect(data[3]).toBe(0); // corner
    expect(data[(15 * 60 + 30) * 4 + 3]).toBe(255); // car body
    expect(data[(13 * 60 + 15) * 4 + 3]).toBe(255); // headlight
  });
  it('trims to the car', () => {
    const data = image(60, 30);
    removeBackground(data, 60, 30);
    expect(opaqueBounds(data, 60, 30)).toEqual({ x: 10, y: 8, w: 40, h: 14 });
  });
  it('leaves photos with a dark scene untouched', () => {
    const data = new Uint8ClampedArray(20 * 10 * 4).fill(40);
    expect(removeBackground(data, 20, 10)).toBe(false);
    expect(data[3]).toBe(40);
  });
});
