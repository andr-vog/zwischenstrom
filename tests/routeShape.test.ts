import { describe, expect, it } from 'vitest';
import { simplifyPolyline } from '../server/services/routeShape';

describe('simplifyPolyline', () => {
  it('keeps only the ends of a straight stretch', () => {
    const line: Array<[number, number]> = Array.from({ length: 5000 }, (_, i) => [
      8,
      50 + i * 1e-4,
    ]);
    expect(simplifyPolyline(line)).toEqual([line[0], line[4999]]);
  });

  it('keeps a bend, however many points come before and after it', () => {
    const north = Array.from({ length: 3000 }, (_, i): [number, number] => [8, 50 + i * 1e-4]);
    const east = Array.from({ length: 3000 }, (_, i): [number, number] => [
      8 + (i + 1) * 1e-4,
      north[2999][1],
    ]);
    expect(simplifyPolyline([...north, ...east])).toEqual([north[0], north[2999], east[2999]]);
  });

  it('keeps a turn of a few metres', () => {
    const line: Array<[number, number]> = [
      [8, 50],
      [8.0001, 50.0005],
      [8, 50.001],
    ];
    expect(simplifyPolyline(line)).toEqual(line);
  });
});
