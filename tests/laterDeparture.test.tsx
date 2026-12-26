import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { followTripTime, isLaterDeparture, shouldAdoptSoc, withTripTime } from '../shared/tracking';
import { TripTimePicker } from '../src/components/TripTimePicker';

const NOW = Date.parse('2026-12-25T18:10:00Z');
const inMinutes = (min: number) => new Date(NOW + min * 60_000).toISOString();
const reading = (ageMin: number, socPct = 43) => ({
  socPct,
  updatedAt: inMinutes(-ageMin),
  source: 'MyŠkoda',
});

describe('later departure', () => {
  it('starts more than an hour from now', () => {
    expect(isLaterDeparture(undefined, NOW)).toBe(false);
    expect(isLaterDeparture('gestern', NOW)).toBe(false);
    expect(isLaterDeparture(inMinutes(-600), NOW)).toBe(false);
    expect(isLaterDeparture(inMinutes(60), NOW)).toBe(false);
    expect(isLaterDeparture(inMinutes(61), NOW)).toBe(true);
  });
});

describe('start level when the trip time is changed', () => {
  const tomorrow = { departureTimeIso: inMinutes(800), arrivalTimeIso: undefined };
  const now = { departureTimeIso: undefined, arrivalTimeIso: undefined };

  it('returns to the level of the car when a later trip starts now again', () => {
    expect(withTripTime({ ...tomorrow, startSocPct: 100 }, now, 43, NOW)).toEqual({
      ...now,
      startSocPct: 43,
    });
  });

  it('stays when the car is unknown', () => {
    expect(withTripTime({ ...tomorrow, startSocPct: 100 }, now, undefined, NOW).startSocPct).toBe(
      100,
    );
  });

  it('stays while the trip was not or is still later', () => {
    expect(withTripTime({ ...now, startSocPct: 60 }, tomorrow, 43, NOW).startSocPct).toBe(60);
    const arrive = { departureTimeIso: undefined, arrivalTimeIso: inMinutes(900) };
    expect(withTripTime({ ...tomorrow, startSocPct: 80 }, arrive, 43, NOW).startSocPct).toBe(80);
    const soon = { departureTimeIso: inMinutes(30), arrivalTimeIso: undefined };
    expect(withTripTime({ ...now, startSocPct: 60 }, soon, 43, NOW).startSocPct).toBe(60);
  });
});

describe('following the trip time', () => {
  const later = {
    reading: reading(10),
    now: NOW,
    cardView: 'destinations',
    departureTimeIso: inMinutes(800) as string | undefined,
    startSocPct: 100,
    lastKnownSocPct: 43,
    wasLater: false,
  };
  const back = { ...later, departureTimeIso: undefined, wasLater: true };

  it('remembers a later trip without touching the level', () => {
    expect(followTripTime(later)).toEqual({
      startSocPct: 100,
      lastKnownSocPct: 43,
      wasLater: true,
    });
  });

  it('takes the level of the car once the trip is a current one', () => {
    const released = { startSocPct: 43, lastKnownSocPct: 43, wasLater: false };
    expect(followTripTime(back)).toEqual(released);
    // Also when only the clock has moved on.
    expect(followTripTime({ ...back, departureTimeIso: inMinutes(20) })).toEqual(released);
  });

  it('keeps the level without a reading, but lets the next one replace it', () => {
    const next = followTripTime({ ...back, reading: reading(60) });
    expect(next).toEqual({ startSocPct: 100, lastKnownSocPct: 100, wasLater: false });
    expect(shouldAdoptSoc({ ...next, reading: reading(1, 80), now: NOW, cardView: 'home' })).toBe(
      true,
    );
  });

  it('leaves a level the driver set for a current trip alone', () => {
    expect(followTripTime({ ...back, wasLater: false })).toEqual({
      startSocPct: 100,
      lastKnownSocPct: 43,
      wasLater: false,
    });
  });

  it('waits while a planned route or a drive is shown', () => {
    for (const cardView of ['result', 'drive'])
      expect(followTripTime({ ...back, cardView })).toEqual({
        startSocPct: 100,
        lastKnownSocPct: 43,
        wasLater: true,
      });
  });
});

describe('level row of the trip time picker', () => {
  const render = (departureTimeIso?: string, liveSocPct?: number) =>
    renderToStaticMarkup(
      <TripTimePicker
        value={{ departureTimeIso, startSocPct: 70 }}
        liveSocPct={liveSocPct}
        onChange={() => {}}
      />,
    );
  const tomorrow = new Date(Date.now() + 24 * 3_600_000).toISOString();

  it('appears for a later departure and names the level of the car', () => {
    const html = render(tomorrow, 43);
    expect(html).toContain('Ladestand bei Abfahrt');
    expect(html).toContain('70 %');
    expect(html).toContain('Auto meldet jetzt 43 %');
    expect(render(tomorrow)).not.toContain('Auto meldet');
  });

  it('is hidden for a trip that starts now or soon', () => {
    expect(render()).not.toContain('Ladestand');
    expect(render(new Date(Date.now() + 20 * 60_000).toISOString())).not.toContain('Ladestand');
  });
});
