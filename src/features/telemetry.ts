import { freshReading } from '../../shared/tracking';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { LiveSocReading } from '../../shared/types';
import { useFields } from '../state/planner';
import { apiFetch, readJson } from '../lib/apiClient';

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
  const applyLiveSocReading = useCallback(
    (reading: LiveSocReading) => {
      if (!freshReading(reading, Date.now())) {
        setSocMessage('Akkustand veraltet oder ungültig. Bitte manuell prüfen.');
        return;
      }
      setSocMessage('');
      setLiveSocReading(reading);
      if (isDriving || reviewTrip) return;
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
      const res = await apiFetch('/api/live-soc/fetch', {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(liveSocConfig),
      });
      const data = await readJson<{ ok: boolean; reading?: LiveSocReading }>(res);
      if (controller.signal.aborted) return;
      if (data.ok && data.reading) {
        applyLiveSocReading(data.reading);
      } else setSocMessage('Kein aktueller Akkustand verfügbar.');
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
    applyLiveSocReading,
    setFetchingSoc,
    setSettingsInitialTab,
    setShowSettingsModal,
  ]);

  return { handleFetchLiveSoc, applyLiveSocReading, isDriving, socMessage };
}
