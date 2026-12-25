import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { planningReading, shouldAdoptSoc } from '../shared/tracking';
import { createApiApp } from '../server/app.js';
import { SocSource } from '../src/components/SocSource';
import { DEFAULT_LIVE_SOC_CONFIG } from '../src/lib/storage';

const NOW = Date.parse('2026-12-25T18:10:00Z');
const minutesAgo = (min: number) => new Date(NOW - min * 60_000).toISOString();
const reading = (min: number, socPct = 75) => ({
  socPct,
  updatedAt: minutesAgo(min),
  source: 'MyŠkoda',
});

describe('battery level of the parked car for planning', () => {
  it('accepts readings of the last 45 minutes, because the car is polled every 15', () => {
    expect(planningReading(reading(16), NOW)).not.toBeNull();
    expect(planningReading(reading(44), NOW)).not.toBeNull();
    expect(planningReading(reading(46), NOW)).toBeNull();
    expect(planningReading(reading(-5), NOW)).toBeNull();
    expect(planningReading(reading(1, 110), NOW)).toBeNull();
    expect(planningReading(null, NOW)).toBeNull();
  });

  const base = {
    reading: reading(10),
    now: NOW,
    cardView: 'home',
    startSocPct: 80,
    lastKnownSocPct: 80,
    departureTimeIso: undefined as string | undefined,
  };

  it('is taken over while the driver has not set a level', () => {
    expect(shouldAdoptSoc(base)).toBe(true);
    expect(shouldAdoptSoc({ ...base, startSocPct: 95 })).toBe(false);
    expect(shouldAdoptSoc({ ...base, reading: reading(60) })).toBe(false);
  });

  it('leaves a planned route and a running drive alone', () => {
    expect(shouldAdoptSoc({ ...base, cardView: 'result' })).toBe(false);
    expect(shouldAdoptSoc({ ...base, cardView: 'drive' })).toBe(false);
  });

  it('does not use the current level for a departure more than an hour away', () => {
    expect(shouldAdoptSoc({ ...base, departureTimeIso: minutesAgo(-30) })).toBe(true);
    expect(shouldAdoptSoc({ ...base, departureTimeIso: minutesAgo(-600) })).toBe(false);
  });

  it('is read from the own server by default', () => {
    expect(DEFAULT_LIVE_SOC_CONFIG.provider).toBe('webhook');
  });
});

describe('time of a pushed reading', () => {
  const push = async (updatedAt?: string) => {
    const app = createApiApp(() => ({}));
    const res = await app.request('/api/telemetry/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ soc: 75, updatedAt }),
    });
    return Date.parse(((await res.json()) as { reading: { updatedAt: string } }).reading.updatedAt);
  };

  it('keeps the time of the sender', async () => {
    const sent = new Date(Date.now() - 20 * 60_000).toISOString();
    expect(await push(sent)).toBe(Date.parse(sent));
  });

  it('uses the time of receipt when the time is missing, invalid or in the future', async () => {
    for (const value of [undefined, 'gestern', new Date(Date.now() + 3_600_000).toISOString()])
      expect(Math.abs((await push(value)) - Date.now())).toBeLessThan(5000);
  });
});

describe('origin of the start level', () => {
  it('names time and charging only while the level still comes from the car', () => {
    const html = renderToStaticMarkup(
      <SocSource reading={{ ...reading(10), isCharging: true }} startSocPct={75} now={NOW} />,
    );
    expect(html).toContain('Aus dem Auto');
    expect(html).toContain('Stand');
    expect(html).toContain('lädt gerade');
    expect(
      renderToStaticMarkup(<SocSource reading={reading(10)} startSocPct={90} now={NOW} />),
    ).toBe('');
    expect(
      renderToStaticMarkup(<SocSource reading={reading(60)} startSocPct={75} now={NOW} />),
    ).toBe('');
  });
});
