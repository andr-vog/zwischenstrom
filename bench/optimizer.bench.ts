import { bench, describe } from 'vitest';
import { optimizeChargingStops } from '../shared/optimizer';
import { DEFAULT_VEHICLES } from '../shared/vehicles';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage';
import { syntheticChargers, syntheticSamples } from '../tests/support/syntheticRoute';

// Repeatable synthetic workloads: run with `npm run bench`.
const vehicle = DEFAULT_VEHICLES[0];
const cases = [
  { name: 'short 150 km, 4 chargers', km: 150, every: 35 },
  { name: 'medium 450 km, 15 chargers', km: 450, every: 30 },
  { name: 'long 1100 km, 44 chargers', km: 1100, every: 25 },
];

describe('optimizeChargingStops', () => {
  for (const c of cases) {
    const samples = syntheticSamples(c.km, { stepKm: 4 });
    const chargers = syntheticChargers(c.km, c.every);
    bench(c.name, () => {
      optimizeChargingStops(samples, chargers, vehicle, DEFAULT_TRIP_OPTIONS);
    });
  }
});
