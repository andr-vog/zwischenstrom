import { planningReading } from '../../shared/tracking';
import type { LiveSocReading } from '../../shared/types';
import { useI18n } from '../lib/i18n';

/** Says that the start level comes from the car, as long as the driver has not changed it. */
export function SocSource({
  reading,
  startSocPct,
  now = Date.now(),
}: {
  reading: LiveSocReading | null;
  startSocPct: number;
  now?: number;
}) {
  const { t } = useI18n();
  const current = planningReading(reading, now);
  if (!current || current.socPct !== startSocPct) return null;
  const time = new Date(current.updatedAt).toLocaleTimeString('de-DE', {
    hour: '2-digit',
    minute: '2-digit',
  });
  return (
    <span className="text-[11px] text-slate-400">
      {t(`Aus dem Auto · Stand ${time}`, `From the car · as of ${time}`)}
      {current.isCharging && t(' · lädt gerade', ' · charging')}
    </span>
  );
}
