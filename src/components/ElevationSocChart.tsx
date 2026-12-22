import { useMemo, useState } from 'react';
import { useI18n } from '../lib/i18n';

const pad = { top: 14, right: 42, bottom: 24, left: 36 };
import type { RouteProfilePoint } from '../../shared/types';

interface ElevationSocChartProps {
  profile: RouteProfilePoint[];
  minChargerSoc: number;
}

export function ElevationSocChart({ profile, minChargerSoc }: ElevationSocChartProps) {
  const { t } = useI18n();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const width = 680;
  const height = 165;
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;

  const stats = useMemo(() => {
    if (!profile.length) return null;
    const maxKm = Math.max(1, profile[profile.length - 1].distanceKm);
    const elevs = profile.map((p) => p.elevationM);
    const minElev = Math.floor(Math.min(...elevs) / 50) * 50;
    const maxElev = Math.max(minElev + 150, Math.ceil(Math.max(...elevs) / 50) * 50);

    const xOf = (km: number) => pad.left + (km / maxKm) * innerW;
    const ySoc = (soc: number) =>
      pad.top + innerH - (Math.max(0, Math.min(100, soc)) / 100) * innerH;
    const yElev = (elev: number) =>
      pad.top + innerH - ((elev - minElev) / (maxElev - minElev)) * innerH;

    const elevCoords = profile.map(
      (p) => `${xOf(p.distanceKm).toFixed(1)},${yElev(p.elevationM).toFixed(1)}`,
    );
    const elevAreaPath = `M ${xOf(0).toFixed(1)},${(pad.top + innerH).toFixed(1)} L ${elevCoords.join(' L ')} L ${xOf(maxKm).toFixed(1)},${(pad.top + innerH).toFixed(1)} Z`;

    const socPath = profile
      .map(
        (p, i) =>
          `${i === 0 ? 'M' : 'L'} ${xOf(p.distanceKm).toFixed(1)},${ySoc(p.socPct).toFixed(1)}`,
      )
      .join(' ');

    const stopMarkers = profile
      .filter((p) => p.isChargingStop)
      .reduce<Array<{ km: number; arrival: number; departure: number; name: string }>>((acc, p) => {
        const prev = acc[acc.length - 1];
        if (prev && Math.abs(prev.km - p.distanceKm) < 0.1) {
          prev.departure = p.socPct;
        } else {
          acc.push({
            km: p.distanceKm,
            arrival: p.socPct,
            departure: p.socPct,
            name: p.stopName || 'Ladestopp',
          });
        }
        return acc;
      }, []);

    return {
      maxKm,
      minElev,
      maxElev,
      xOf,
      ySoc,
      yElev,
      elevAreaPath,
      socPath,
      stopMarkers,
    };
  }, [profile, innerW, innerH]);

  if (!stats || profile.length < 2) return null;

  const hovered = hoverIdx !== null ? profile[hoverIdx] : null;

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * width;
    const targetKm = ((relX - pad.left) / innerW) * stats.maxKm;
    let best = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < profile.length; i++) {
      const diff = Math.abs(profile[i].distanceKm - targetKm);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = i;
      }
    }
    setHoverIdx(best);
  };

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-3">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-3 font-medium text-slate-300">
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-3 rounded-sm bg-emerald-400" />
            {t('Akku-SoC (%)', 'Battery SoC (%)')}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-3 rounded-sm bg-sky-500/40 border border-sky-400/50" />
            {t('Höhenprofil', 'Elevation')} ({stats.minElev}–{stats.maxElev} m)
          </span>
        </div>

        {hovered ? (
          <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-slate-300">
            <span className="font-semibold text-white">km {Math.round(hovered.distanceKm)}</span>
            <span className="font-semibold text-emerald-400">{Math.round(hovered.socPct)}%</span>
            <span className="text-sky-300">{hovered.elevationM} m</span>
            <span>{hovered.tempC.toFixed(0)} °C</span>
            <span className={hovered.headwindKmh > 5 ? 'text-amber-300' : 'text-slate-400'}>
              {hovered.headwindKmh >= 0
                ? `${t('Gegenwind', 'Headwind')} ${Math.round(hovered.headwindKmh)} km/h`
                : `${t('Rückenwind', 'Tailwind')} ${Math.round(Math.abs(hovered.headwindKmh))} km/h`}
            </span>
          </div>
        ) : (
          <span className="text-[11px] text-slate-500">
            {t('Maus über Diagramm bewegen für Details', 'Hover chart for details')}
          </span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-36 select-none overflow-visible"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          <linearGradient id="elevFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.03" />
          </linearGradient>
        </defs>

        {/* Horizontal grid lines (SoC 0, 25, 50, 75, 100) */}
        {[0, 25, 50, 75, 100].map((v) => (
          <g key={v}>
            <line
              x1={pad.left}
              x2={width - pad.right}
              y1={stats.ySoc(v)}
              y2={stats.ySoc(v)}
              stroke="rgba(148,163,184,0.12)"
              strokeDasharray={v === 0 ? undefined : '3 3'}
            />
            <text
              x={pad.left - 6}
              y={stats.ySoc(v) + 3.5}
              textAnchor="end"
              fill="#94a3b8"
              fontSize="10"
            >
              {v}%
            </text>
          </g>
        ))}

        {/* Right axis elevation labels */}
        {[stats.minElev, Math.round((stats.minElev + stats.maxElev) / 2), stats.maxElev].map(
          (el) => (
            <text
              key={el}
              x={width - pad.right + 5}
              y={stats.yElev(el) + 3.5}
              textAnchor="start"
              fill="#7dd3fc"
              fillOpacity="0.7"
              fontSize="9.5"
            >
              {el}m
            </text>
          ),
        )}

        {/* Minimum charger arrival SoC floor line */}
        <line
          x1={pad.left}
          x2={width - pad.right}
          y1={stats.ySoc(minChargerSoc)}
          y2={stats.ySoc(minChargerSoc)}
          stroke="#f59e0b"
          strokeOpacity="0.45"
          strokeDasharray="4 4"
        />

        {/* Elevation shaded area */}
        <path
          d={stats.elevAreaPath}
          fill="url(#elevFill)"
          stroke="#38bdf8"
          strokeOpacity="0.35"
          strokeWidth="1"
        />

        {/* SoC curve */}
        <path
          d={stats.socPath}
          fill="none"
          stroke="#10b981"
          strokeWidth="2.6"
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {/* Charging stop vertical highlights */}
        {stats.stopMarkers.map((st, idx) => (
          <g key={idx}>
            <line
              x1={stats.xOf(st.km)}
              x2={stats.xOf(st.km)}
              y1={stats.ySoc(st.arrival)}
              y2={stats.ySoc(st.departure)}
              stroke="#fbbf24"
              strokeWidth="3.5"
              strokeLinecap="round"
            />
            <circle
              cx={stats.xOf(st.km)}
              cy={stats.ySoc(st.departure)}
              r="4"
              fill="#fbbf24"
              stroke="#020617"
              strokeWidth="1.5"
            />
          </g>
        ))}

        {/* X axis km labels */}
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const km = Math.round(stats.maxKm * f);
          return (
            <text
              key={f}
              x={stats.xOf(stats.maxKm * f)}
              y={height - 5}
              textAnchor="middle"
              fill="#94a3b8"
              fontSize="10"
            >
              {km} km
            </text>
          );
        })}

        {/* Hover crosshair */}
        {hovered && (
          <g>
            <line
              x1={stats.xOf(hovered.distanceKm)}
              x2={stats.xOf(hovered.distanceKm)}
              y1={pad.top}
              y2={pad.top + innerH}
              stroke="#e2e8f0"
              strokeOpacity="0.4"
              strokeDasharray="2 2"
            />
            <circle
              cx={stats.xOf(hovered.distanceKm)}
              cy={stats.ySoc(hovered.socPct)}
              r="4.5"
              fill="#10b981"
              stroke="#ffffff"
              strokeWidth="1.5"
            />
          </g>
        )}
      </svg>
    </div>
  );
}
