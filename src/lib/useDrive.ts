import { useEffect, useMemo, useRef, useState } from 'react';
import { advanceTrack, expectedSoc, roadPoints, type Fix, type Track } from '../../shared/tracking';
import type { LatLng, RoutePlanResponse } from '../../shared/types';

export function useDrive(plan: RoutePlanResponse, onGpsUpdate: (p: LatLng | null) => void) {
  const road = useMemo(() => roadPoints(plan), [plan]);
  const [fix, setFix] = useState<Fix>();
  const [track, setTrack] = useState<Track>();
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now);
  const report = useRef(onGpsUpdate);
  report.current = onGpsUpdate;
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    setTrack(undefined);
    setFix(undefined);
    if (!navigator.geolocation) {
      setError('GPS nicht verfügbar');
      return;
    }
    const id = navigator.geolocation.watchPosition(
      ({ coords: c, timestamp }) => {
        if (c.accuracy > 80 || !Number.isFinite(c.accuracy)) {
          setError('GPS zu ungenau');
          return;
        }
        const next = {
          lat: c.latitude,
          lng: c.longitude,
          accuracy: c.accuracy,
          time: timestamp,
          speedKmh: c.speed !== null && c.speed >= 0 ? Math.round(c.speed * 3.6) : null,
        };
        setNow(Date.now());
        setTrack((prev) => advanceTrack(road, next, prev));
        setFix(next);
        setError('');
        report.current({ lat: next.lat, lng: next.lng });
      },
      () => setError('Kein GPS-Signal'),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 12000 },
    );
    return () => {
      navigator.geolocation.clearWatch(id);
      report.current(null);
    };
  }, [road]);
  const valid = fix && !error && now - fix.time <= 30000;
  const km = track?.km ?? 0;
  return {
    now,
    km,
    gpsPos: valid ? fix : null,
    gpsError: error || (fix && !valid ? 'GPS veraltet' : ''),
    offRoute: Boolean(valid && track?.offRoute),
    expected: valid && track && !track.misses ? expectedSoc(plan.profile, km) : undefined,
  };
}
