import { followTripTime, planningReading, shouldAdoptSoc } from '../../shared/tracking';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { LiveSocConfig, LiveSocReading } from '../../shared/types';
import { getPlannerStore, useFields } from '../state/planner';
import { apiFetch, readJson } from '../lib/apiClient';

async function requestReading(
  config: LiveSocConfig,
  signal: AbortSignal,
): Promise<LiveSocReading | null> {
  const res = await apiFetch('/api/live-soc/fetch', {
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  const data = await readJson<{ ok: boolean; reading?: LiveSocReading }>(res);
  return (data.ok && data.reading) || null;
}

export function useTelemetry() {
  const {
    setOptions,
    liveSocConfig,
    options,
    setOrigin,
    cardView,
    reviewTrip,
    setLiveSocReading,
    setFetchingSoc,
  } = useFields(
    'setOptions',
    'liveSocConfig',
    'options',
    'setOrigin',
    'cardView',
    'reviewTrip',
    'setLiveSocReading',
    'setFetchingSoc',
  );
  const { departureTimeIso, arrivalTimeIso } = options;
  const [socMessage, setSocMessage] = useState('');
  const isDriving = cardView === 'drive';
  const socRequest = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      socRequest.current?.abort();
    },
    [liveSocConfig, isDriving],
  );
  // Start level that did not come from the driver: the default or the last one from the car.
  const lastKnownSoc = useRef(getPlannerStore().getState().options.startSocPct);

  const wasLater = useRef(false);
  const syncStartLevel = useCallback(() => {
    const { options, cardView: view, liveSocReading } = getPlannerStore().getState();
    const next = followTripTime({
      reading: liveSocReading,
      now: Date.now(),
      cardView: view,
      // Close enough here: a wanted arrival lies even later than the departure.
      departureTimeIso: options.departureTimeIso ?? options.arrivalTimeIso,
      startSocPct: options.startSocPct,
      lastKnownSocPct: lastKnownSoc.current,
      wasLater: wasLater.current,
    });
    wasLater.current = next.wasLater;
    lastKnownSoc.current = next.lastKnownSocPct;
    if (next.startSocPct !== options.startSocPct)
      setOptions((prev) => ({ ...prev, startSocPct: next.startSocPct }));
  }, [setOptions]);
  useEffect(syncStartLevel, [syncStartLevel, departureTimeIso, arrivalTimeIso, cardView]);

  // The server already has the level of the car, so read it when the app is opened.
  useEffect(() => {
    if (liveSocConfig.provider !== 'webhook') return;
    const controller = new AbortController();
    const refresh = async () => {
      if (document.visibilityState !== 'visible') return;
      const reading = await requestReading(liveSocConfig, controller.signal).catch(() => null);
      if (!reading || controller.signal.aborted) return;
      setLiveSocReading(reading);
      // The app may have been open since the evening before.
      syncStartLevel();
      const { options, cardView: view } = getPlannerStore().getState();
      const adopt = shouldAdoptSoc({
        reading,
        now: Date.now(),
        cardView: view,
        startSocPct: options.startSocPct,
        lastKnownSocPct: lastKnownSoc.current,
        departureTimeIso: options.departureTimeIso ?? options.arrivalTimeIso,
      });
      if (!adopt) return;
      lastKnownSoc.current = reading.socPct;
      setOptions((prev) => ({ ...prev, startSocPct: reading.socPct }));
    };
    void refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => {
      controller.abort();
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [liveSocConfig, setLiveSocReading, setOptions, syncStartLevel]);

  const applyLiveSocReading = useCallback(
    (reading: LiveSocReading) => {
      if (isDriving) {
        // The drive view judges the age itself and asks for the level when it is too old.
        setSocMessage('');
        setLiveSocReading(reading);
        return;
      }
      if (!planningReading(reading, Date.now())) {
        setSocMessage('Akkustand veraltet oder ungültig. Bitte manuell prüfen.');
        return;
      }
      setSocMessage('');
      setLiveSocReading(reading);
      if (reviewTrip) return;
      lastKnownSoc.current = reading.socPct;
      setOptions((prev) => ({
        ...prev,
        startSocPct: reading.socPct,
        liveBatteryTempC:
          typeof reading.batteryTempC === 'number' ? reading.batteryTempC : prev.liveBatteryTempC,
      }));
      if (typeof reading.lat === 'number' && typeof reading.lng === 'number') {
        setOrigin({
          label: `Fahrzeug-Position (${reading.source})`,
          lat: reading.lat,
          lng: reading.lng,
        });
      }
    },
    [isDriving, reviewTrip, setLiveSocReading, setOptions, setOrigin],
  );

  const handleFetchLiveSoc = useCallback(async () => {
    socRequest.current?.abort();
    const controller = new AbortController();
    socRequest.current = controller;
    setFetchingSoc(true);
    try {
      const reading = await requestReading(liveSocConfig, controller.signal);
      if (controller.signal.aborted) return;
      if (reading) applyLiveSocReading(reading);
      else if (!isDriving) setSocMessage('Kein aktueller Akkustand verfügbar.');
    } catch (e) {
      if (!controller.signal.aborted)
        setSocMessage(
          e instanceof Error && e.name === 'ApiError'
            ? e.message
            : 'Fahrzeugdaten konnten nicht abgerufen werden.',
        );
    } finally {
      if (socRequest.current === controller) setFetchingSoc(false);
    }
  }, [liveSocConfig, isDriving, applyLiveSocReading, setFetchingSoc]);

  return { handleFetchLiveSoc, applyLiveSocReading, isDriving, socMessage };
}
