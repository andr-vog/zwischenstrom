import type { Map as MapLibreMap } from 'maplibre-gl';
import { useEffect, useState, type RefObject } from 'react';
import type { ChargerStation } from '../../shared/types';
import { apiFetch, readJson } from './apiClient';

/** From this zoom on, the map shows a few kilometres, little enough to list every charger. */
const MIN_ZOOM = 13;

/** All fast chargers around the middle of the map, once it is zoomed in far enough. */
export function useAreaChargers(map: RefObject<MapLibreMap | null>, active: boolean) {
  const [chargers, setChargers] = useState<ChargerStation[]>([]);

  useEffect(() => {
    const current = map.current;
    if (!active || !current) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let request: AbortController | undefined;
    const load = () => {
      clearTimeout(timer);
      request?.abort();
      if (current.getZoom() < MIN_ZOOM) {
        setChargers([]);
        return;
      }
      timer = setTimeout(async () => {
        request = new AbortController();
        const { lat, lng } = current.getCenter();
        try {
          const res = await apiFetch(`/api/chargers/area?lat=${lat}&lng=${lng}`, {
            signal: request.signal,
          });
          const body = await readJson<{ chargers?: ChargerStation[] }>(res);
          setChargers(body.chargers ?? []);
        } catch {
          // Moving the map again asks again.
        }
      }, 500);
    };
    load();
    current.on('moveend', load);
    return () => {
      current.off('moveend', load);
      clearTimeout(timer);
      request?.abort();
      setChargers([]);
    };
  }, [map, active]);

  return chargers;
}
