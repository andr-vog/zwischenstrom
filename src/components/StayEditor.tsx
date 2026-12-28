import { Hourglass } from 'lucide-react';
import { getNetworkById } from '../../shared/networks';
import type { FastChargeWish, StayOptions } from '../../shared/types';
import { useI18n } from '../lib/i18n';
import { formatStay } from '../lib/tripText';

const DURATIONS_MIN = [15, 30, 45, 60, 90, 120, 180, 240, 360, 480, 600, 720, 1440, 2880];
const LEVELS_PCT = [80, 90, 100];
const SOCKET_KW = 2.3;
const WALLBOX_KW = 11;
const FAST_NETWORKS = ['aral-pulse', 'smatrics', 'tesla', 'ionity', 'ewe-go'];
const FAST_LEVELS_PCT = [50, 60, 70, 80, 90, 100];
const SELECT =
  'h-10 min-w-0 rounded-xl border border-white/10 bg-field px-2 text-xs text-slate-100';

/**
 * How long the car is parked at a place, and whether it charges there. With `onFastCharge`, a
 * fast charge can be chosen instead of a stay.
 */
export function StayEditor({
  place,
  stay,
  onChange,
  fastCharge,
  onFastCharge,
}: {
  place: string;
  stay: StayOptions | undefined;
  onChange: (stay: StayOptions | undefined) => void;
  fastCharge?: FastChargeWish;
  onFastCharge?: (wish: FastChargeWish | undefined) => void;
}) {
  const { t } = useI18n();
  const change = (next: Partial<StayOptions>) =>
    onChange({ minutes: 60, chargePowerKw: 0, chargeToSocPct: 80, ...stay, ...next });

  return (
    <div
      role="group"
      aria-label={t(`Aufenthalt in ${place}`, `Stay in ${place}`)}
      className="flex flex-wrap items-center gap-1.5 pb-1 pl-3 text-xs"
    >
      <Hourglass aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-violet-300" />
      {onFastCharge && (
        <select
          aria-label={t('Schnellladen', 'Fast charge')}
          className={SELECT}
          value={fastCharge ? fastCharge.network || 'any' : ''}
          onChange={(e) => {
            const value = e.target.value;
            onFastCharge(
              value
                ? { toSocPct: fastCharge?.toSocPct ?? 80, network: value === 'any' ? '' : value }
                : undefined,
            );
          }}
        >
          <option value="">{t('Nicht schnellladen', 'No fast charge')}</option>
          <option value="any">{t('⚡ Schnellladen: egal wo', '⚡ Fast charge: any')}</option>
          {FAST_NETWORKS.map((id) => (
            <option key={id} value={id}>
              ⚡ {getNetworkById(id)?.name}
            </option>
          ))}
        </select>
      )}
      {fastCharge && onFastCharge && (
        <select
          aria-label={t('Schnellladen bis', 'Fast charge to')}
          className={SELECT}
          value={fastCharge.toSocPct}
          onChange={(e) => onFastCharge({ ...fastCharge, toSocPct: Number(e.target.value) })}
        >
          {FAST_LEVELS_PCT.map((pct) => (
            <option key={pct} value={pct}>
              {t('bis', 'to')} {pct} %
            </option>
          ))}
        </select>
      )}
      <select
        aria-label={t('Dauer', 'Duration')}
        className={SELECT}
        value={stay?.minutes ?? 0}
        onChange={(e) => {
          const minutes = Number(e.target.value);
          if (minutes > 0) change({ minutes });
          else onChange(undefined);
        }}
      >
        <option value={0}>{t('Kein Aufenthalt', 'No stay')}</option>
        {DURATIONS_MIN.map((minutes) => (
          <option key={minutes} value={minutes}>
            {formatStay(minutes)}
          </option>
        ))}
      </select>
      {stay && (
        <select
          aria-label={t('Laden', 'Charging')}
          className={SELECT}
          value={stay.chargePowerKw}
          onChange={(e) => change({ chargePowerKw: Number(e.target.value) })}
        >
          <option value={0}>{t('Nicht laden', 'No charging')}</option>
          <option value={SOCKET_KW}>{t('Steckdose 2,3 kW', 'Socket 2.3 kW')}</option>
          <option value={WALLBOX_KW}>{t('Wallbox 11 kW', 'Wallbox 11 kW')}</option>
        </select>
      )}
      {stay && stay.chargePowerKw > 0 && (
        <select
          aria-label={t('Laden bis', 'Charge to')}
          className={SELECT}
          value={stay.chargeToSocPct}
          onChange={(e) => change({ chargeToSocPct: Number(e.target.value) })}
        >
          {LEVELS_PCT.map((pct) => (
            <option key={pct} value={pct}>
              {t('bis', 'to')} {pct} %
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
