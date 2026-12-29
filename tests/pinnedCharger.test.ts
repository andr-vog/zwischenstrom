import { describe, expect, it } from 'vitest';
import { addPinnedChargers } from '../server/planning/pinnedChargers';
import { parsePinnedChargerId, pinnedChargerId } from '../shared/pinnedCharger';
import type { ChargerStation } from '../shared/types';

const charger = (id: string, operator: string, lat: number, routeKm = 300): ChargerStation => ({
  id,
  name: operator,
  operator,
  networkId: null,
  lat,
  lng: 9.2441,
  maxPowerKw: 300,
  connectorTypes: ['CCS'],
  distanceFromRouteKm: 0.1,
  routeKm,
  source: 'mobidata',
});

const aral = charger('mobi-1', 'Aral pulse', 48.95704);
const pin = pinnedChargerId(aral);

describe('a charger picked on the map', () => {
  it('keeps its position in the id, also when picked again', () => {
    expect(parsePinnedChargerId(pin)).toEqual({ lat: 48.95704, lng: 9.2441, stationId: 'mobi-1' });
    expect(pinnedChargerId({ ...aral, id: pin })).toBe(pin);
    expect(parsePinnedChargerId('mobi-1')).toBeNull();
  });

  it('joins the candidates under that id and replaces the same site from the search', () => {
    const fromSearch = charger('tomtom-9', 'Aral pulse', 48.9571);
    const other = charger('mobi-2', 'EnBW', 49.04, 290);
    const { chargers, missing } = addPinnedChargers([other, fromSearch], [aral], [pin]);
    expect(chargers.map((c) => c.id)).toEqual(['mobi-2', pin]);
    expect(missing).toBe(0);
  });

  it('prefers the picked entry over a nearer neighbour', () => {
    const neighbour = charger('mobi-3', 'ALDI', 48.95704);
    const picked = charger('mobi-1', 'Aral pulse', 48.958);
    const found = addPinnedChargers([], [neighbour, picked], [pin]).chargers;
    expect(found.map((c) => c.operator)).toEqual(['Aral pulse']);
  });

  it('counts a pick that cannot be found', () => {
    expect(addPinnedChargers([], [], [pin, 'mobi-5'])).toEqual({ chargers: [], missing: 1 });
  });
});
