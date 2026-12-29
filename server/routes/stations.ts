import { Hono } from 'hono';
import { fetchTomTomAvailability, findNearbyDestinationChargers } from '../services/chargers.js';
import { enrichChargersWithEControl, testEControlKey } from '../services/econtrol.js';
import { searchMobidataAtPlaces } from '../services/mobidataChargers.js';
import { geocodePlaces, reverseGeocode } from '../services/geocoding.js';
import { readChargerHistory } from '../services/chargerHistory.js';
import { loadLiveStatus, type LiveStation } from '../services/liveStatus.js';
import type { AppEnv } from '../environment.js';
import { providerFetch } from '../lib/http.js';
export function registerStations(app: Hono, getEnv: () => AppEnv) {
  // Destination Charger Finder ("Lader am Ziel": AC 11/22 kW & DC within ~1.5 km)
  app.post('/api/chargers/nearby', async (c) => {
    const env = getEnv();
    const body = (await c.req.json().catch(() => ({}))) as {
      lat?: number;
      lng?: number;
      radiusM?: number;
      tomtomApiKey?: string;
      econtrolApiKey?: string;
    };
    if (
      typeof body.lat !== 'number' ||
      typeof body.lng !== 'number' ||
      !Number.isFinite(body.lat) ||
      !Number.isFinite(body.lng)
    ) {
      return c.json({ ok: false, chargers: [], error: 'Koordinaten erforderlich.' }, 400);
    }
    const tomtomKey = (body.tomtomApiKey || env.TOMTOM_API_KEY || '').trim() || undefined;
    const econtrolKey = (body.econtrolApiKey || env.ECONTROL_API_KEY || '').trim() || undefined;
    const econtrolReferer = env.ECONTROL_REFERER || new URL(c.req.url).origin;

    const { chargers, failed } = await findNearbyDestinationChargers(
      body.lat,
      body.lng,
      body.radiusM ?? 1600,
      tomtomKey,
    );
    if (failed) {
      const error = 'Die Ladesäulen-Suche antwortet gerade nicht. Bitte später erneut versuchen.';
      return c.json({ ok: false, chargers: [], error }, 503);
    }
    if (econtrolKey && chargers.length > 0) {
      await enrichChargersWithEControl(chargers, econtrolKey, econtrolReferer);
    }
    return c.json({ ok: true, chargers });
  });

  // All fast chargers in the part of the map the driver looks at, to pick one from.
  app.get('/api/chargers/area', async (c) => {
    const lat = Number(c.req.query('lat') || NaN);
    const lng = Number(c.req.query('lng') || NaN);
    if (!(Math.abs(lat) <= 85 && Math.abs(lng) <= 180)) {
      return c.json({ ok: false, chargers: [], error: 'Koordinaten erforderlich.' }, 400);
    }
    // Snapped to a grid, so moving the map a little is answered from the cache.
    const snap = (v: number) => Math.round(v / 0.02) * 0.02;
    const { stations, partial } = await searchMobidataAtPlaces(
      [{ lat: snap(lat), lng: snap(lng) }],
      [],
      getEnv().TELEMETRY_KV,
      0.03,
    );
    return c.json({ ok: !partial, chargers: stations });
  });

  // Live Charger Stall Availability refresh (used in Live Drive Mode)
  app.post('/api/chargers/availability', async (c) => {
    const env = getEnv();
    const body = (await c.req.json().catch(() => ({}))) as {
      station?: Partial<LiveStation>;
      availabilityId?: string;
      tomtomApiKey?: string;
    };
    const { id, name, operator, networkId, lat, lng } = body.station ?? {};
    let availability =
      Number.isFinite(lat) && Number.isFinite(lng)
        ? await loadLiveStatus({
            id: String(id ?? ''),
            name: String(name ?? ''),
            operator: String(operator ?? ''),
            networkId: typeof networkId === 'string' ? networkId : null,
            lat: Number(lat),
            lng: Number(lng),
          })
        : undefined;
    const apiKey = (body.tomtomApiKey || env.TOMTOM_API_KEY || '').trim();
    if ((!availability || availability.stale) && apiKey && body.availabilityId) {
      availability = (await fetchTomTomAvailability(body.availabilityId, apiKey)) ?? availability;
    }
    return c.json({ ok: Boolean(availability), availability: availability ?? null });
  });

  // Typical load of the favourite chargers, recorded by the self-hosted server.
  app.get('/api/chargers/history', async (c) => {
    const stations = Object.values(await readChargerHistory(getEnv().TELEMETRY_KV));
    return c.json({ stations });
  });

  app.get('/api/geocode', async (c) => {
    const q = c.req.query('q') || '';
    const clientKey = c.req.header('x-tomtom-key') || undefined;
    const tomtomKey = clientKey || getEnv().TOMTOM_API_KEY || undefined;
    const results = await geocodePlaces(q, tomtomKey);
    return c.json({ results });
  });

  app.get('/api/reverse-geocode', async (c) => {
    const lat = Number(c.req.query('lat'));
    const lng = Number(c.req.query('lng'));
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      return c.json({ ok: false, error: 'Gültige Koordinaten erforderlich.' }, 400);
    }
    const clientKey = c.req.header('x-tomtom-key') || undefined;
    const tomtomKey = clientKey || getEnv().TOMTOM_API_KEY || undefined;
    const place = await reverseGeocode(lat, lng, tomtomKey);
    return c.json({ ok: true, place });
  });

  app.post('/api/test-tomtom', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { apiKey?: string };
    const apiKey = (body.apiKey || getEnv().TOMTOM_API_KEY || '').trim();
    if (!apiKey) {
      return c.json({ ok: false, message: 'Kein TomTom API-Key angegeben.' }, 400);
    }

    try {
      const url = `https://api.tomtom.com/search/2/search/Berlin.json?key=${encodeURIComponent(apiKey)}&limit=1`;
      const res = await providerFetch(url, { provider: 'tomtom', timeoutMs: 8000, retries: 0 });
      if (!res.ok) {
        return c.json(
          {
            ok: false,
            message: `TomTom lehnte den Key ab (HTTP ${res.status}). Prüfe ob der Key für Search & Routing API aktiviert ist.`,
          },
          200,
        );
      }
      return c.json({
        ok: true,
        message:
          'TomTom API-Key funktioniert! Live-Verkehr & Live-Ladestations-Belegung sind aktiv.',
      });
    } catch (err) {
      return c.json(
        {
          ok: false,
          message: `Verbindungsfehler zu TomTom: ${err instanceof Error ? err.message : 'Unbekannt'}`,
        },
        502,
      );
    }
  });

  app.post('/api/test-econtrol', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { apiKey?: string };
    const env = getEnv();
    const apiKey = (body.apiKey || env.ECONTROL_API_KEY || '').trim();
    const referer = env.ECONTROL_REFERER || new URL(c.req.url).origin;
    const result = await testEControlKey(apiKey, referer);
    // A rejected key is a valid test result, not a server error.
    return c.json(result);
  });
}
