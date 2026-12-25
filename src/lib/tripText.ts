import { getLanguage } from './i18n';

/** Short text for the length of a stay, for example "1,5 Std." or "2 Tage". */
export function formatStay(minutes: number): string {
  const de = getLanguage() !== 'en';
  if (minutes < 60) return `${minutes} ${de ? 'Min.' : 'min'}`;
  if (minutes >= 1440 && minutes % 1440 === 0) {
    const days = minutes / 1440;
    if (de) return days === 1 ? '1 Tag' : `${days} Tage`;
    return days === 1 ? '1 day' : `${days} days`;
  }
  const hours = String(Number((minutes / 60).toFixed(1)));
  return de ? `${hours.replace('.', ',')} Std.` : `${hours} h`;
}

/** Where a backup charger lies as seen from the planned stop. */
export function backupDistance(offsetKm: number): string {
  const de = getLanguage() !== 'en';
  const km = Math.round(Math.abs(offsetKm));
  if (km < 1) return de ? 'am selben Ort' : 'same place';
  if (offsetKm > 0) return de ? `${km} km weiter` : `${km} km further`;
  return de ? `schon ${km} km vorher` : `${km} km earlier`;
}
