import { LifeBuoy } from 'lucide-react';
import type { BackupCharger } from '../../shared/types';
import { useI18n } from '../lib/i18n';
import { backupDistance } from '../lib/tripText';

/** The charger to drive to when the planned stop is full or out of order. */
export function BackupLine({ backup }: { backup: BackupCharger | undefined }) {
  const { t } = useI18n();
  if (!backup) {
    return (
      <p className="flex items-start gap-1.5 text-xs text-amber-200">
        <LifeBuoy aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        {t(
          'Kein Ausweichlader in Reichweite. Prüfe vor der Ankunft, ob hier etwas frei ist.',
          'No backup charger within reach. Check before arriving whether a charger is free.',
        )}
      </p>
    );
  }
  const free = backup.availability;
  return (
    <p className="flex items-start gap-1.5 text-xs text-slate-300 num">
      <LifeBuoy aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-300" />
      <span>
        {t('Ausweichlader', 'Backup')}: <strong>{backup.name}</strong>, {backup.maxPowerKw} kW,{' '}
        {backupDistance(backup.offsetKm)}, {t('Ankunft mit', 'arrival with')}{' '}
        {Math.round(backup.arrivalSocPct)} %
        {free &&
          !free.stale &&
          free.total > 0 &&
          `, ${free.available}/${free.total} ${t('frei', 'free')}`}
      </span>
    </p>
  );
}
