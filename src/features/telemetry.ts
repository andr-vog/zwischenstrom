import { planningReading, shouldAdoptSoc } from '../../shared/tracking';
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
    setOrigin,
    cardView,
    reviewTrip,
    setShowSettingsModal,
    setSettingsInitialTab,
    setLiveSocReading,
    setFetchingSoc,
  } = useFields(
    'setOptions',
    'liveSocConfig',
    'setOrigin',
    'cardView',
    'reviewTrip',
    'setShowSettingsModal',
    'setSettingsInitialTab',
    'setLiveSocReading',
    'setFetchingSoc',
  );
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

  // The server already has the level of the car, so read it when the app is opened.
  useEffect(() => {
    if (liveSocConfig.provider !== 'webhook') return;
    const controller = new AbortController();
    const refresh = async () => {
      if (document.visibilityState !== 'visible') return;
      const reading = await requestReading(liveSocConfig, controller.signal).catch(() => null);
      if (!reading || controller.signal.aborted) return;
      setLiveSocReading(reading);
      const { options, cardView: view } = getPlannerStore().getState();
      const adopt = shouldAdoptSoc({
        reading,
        now: Date.now(),
        cardView: view,
        startSocPct: options.startSocPct,
        lastKnownSocPct: lastKnownSoc.current,
        // Close enough here: a wanted arrival lies even later than the departure.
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
  }, [liveSocConfig, setLiveSocReading, setOptions]);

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
    if (liveSocConfig.provider === 'none') {
      setSettingsInitialTab('livesoc');
      setShowSettingsModal(true);
      return;
    }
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
  }, [
    liveSocConfig,
    isDriving,
    applyLiveSocReading,
    setFetchingSoc,
    setSettingsInitialTab,
    setShowSettingsModal,
  ]);

  return { handleFetchLiveSoc, applyLiveSocReading, isDriving, socMessage };
}
