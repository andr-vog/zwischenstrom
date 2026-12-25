import { describe, expect, it } from 'vitest';
import { createApiApp } from '../server/app.js';

describe('Hono API Endpoints', () => {
  const app = createApiApp(() => ({}));

  it('GET /api/health returns ok status', async () => {
    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    const data = (await res.json()) as { status: string; service: string };
    expect(data.status).toBe('ok');
    expect(data.service).toBe('Zwischenstrom');
  });

  it('POST /api/telemetry/push stores WiCAN batteryTempC and returns latest live SoC reading', async () => {
    const pushRes = await app.request('/api/telemetry/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        soc: 83,
        batt_temp: 16.5,
        isCharging: false,
        lat: 47.0707,
        lng: 15.4395,
        source: 'WiCAN Pro',
      }),
    });
    expect(pushRes.status).toBe(200);

    const latestRes = await app.request('/api/telemetry/latest');
    expect(latestRes.status).toBe(200);
    const data = (await latestRes.json()) as {
      reading: { socPct: number; batteryTempC?: number; lat: number; lng: number } | null;
    };
    expect(data.reading?.socPct).toBe(83);
    expect(data.reading?.batteryTempC).toBeCloseTo(16.5, 1);
    expect(data.reading?.lat).toBeCloseTo(47.0707, 4);
  });

  it('PUT & GET /api/profile persists synced user profile across devices', async () => {
    const putRes = await app.request('/api/profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vehicles: [{ id: 'id3', name: 'VW ID.3' }],
        activeVehicleId: 'id3',
        options: { startSocPct: 88 },
        homePlace: { id: 'h1', label: 'Zuhause', address: 'Graz', lat: 47.0707, lng: 15.4395 },
        workPlace: null,
        favorites: [],
        recentPlaces: [],
        savedPlans: [],
        calibrationHistory: [],
        updatedAt: new Date().toISOString(),
      }),
    });
    expect(putRes.status).toBe(200);

    const getRes = await app.request('/api/profile');
    expect(getRes.status).toBe(200);
    const data = (await getRes.json()) as {
      profile: { homePlace?: { address?: string } } | null;
    };
    expect(data.profile?.homePlace?.address).toBe('Graz');
  });

  it('PUT & GET /api/active-route syncs planned web route for Android Auto', async () => {
    const putRes = await app.request('/api/active-route', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        originLabel: 'Graz',
        destinationLabel: 'Salzburg',
        totalDistanceKm: 281,
        etaMinutes: 175,
        startSocPct: 90,
        arrivalSocPct: 22,
        nextChargerName: 'IONITY Liezen',
        nextChargerPowerKw: 350,
        nextChargerDistanceKm: 98,
        nextChargerArrivalSocPct: 18,
        nextChargerChargeMin: 19,
        preconditionAtKm: 43,
        currentRoad: 'Richtung Salzburg',
        sentAt: new Date().toISOString(),
      }),
    });
    expect(putRes.status).toBe(200);

    const getRes = await app.request('/api/active-route');
    expect(getRes.status).toBe(200);
    const data = (await getRes.json()) as {
      route: { destinationLabel: string; nextChargerName: string } | null;
    };
    expect(data.route?.destinationLabel).toBe('Salzburg');
    expect(data.route?.nextChargerName).toBe('IONITY Liezen');
  });

  it('POST /api/route/plan rejects incomplete payloads with 400', async () => {
    const res = await app.request('/api/route/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  it.each([{ x: 101 }, { x: 'full' }, { x: 72.5 }, [80]])(
    'POST /api/route/plan rejects the charge levels %j',
    async (chargeTargets) => {
      const place = { lat: 47, lng: 15 };
      const res = await app.request('/api/route/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          origin: place,
          destination: place,
          vehicle: { batteryUsableKwh: 77 },
          options: {
            startSocPct: 80,
            minChargerArrivalSocPct: 10,
            minDestinationSocPct: 10,
            maxChargeTargetSocPct: 80,
            chargeTargets,
          },
        }),
      });
      expect(res.status).toBe(400);
      expect(JSON.stringify(await res.json())).toContain('Ladestand für einen Ladestopp');
    },
  );
});
