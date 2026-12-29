import type { SelectedPlace } from './places';
import { getLanguage } from './i18n';

/** The position of the device as a place, or null if it is not available. */
export function locateDevice(): Promise<SelectedPlace | null> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          label: getLanguage() === 'en' ? 'My location' : 'Mein Standort',
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 },
    );
  });
}
