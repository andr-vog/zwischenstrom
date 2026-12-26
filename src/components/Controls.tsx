import { useId } from 'react';

interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel?: string;
}

export function Switch({ checked, onChange, ariaLabel }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
        checked ? 'border-emerald-400/50 bg-emerald-400' : 'border-white/10 bg-card-hover'
      }`}
    >
      <span
        className={`inline-block h-5 w-5 rounded-full shadow-md transition-transform ${
          checked ? 'translate-x-6 bg-surface' : 'translate-x-1 bg-surface/90'
        }`}
      />
    </button>
  );
}

interface PillSliderProps {
  label?: string;
  /** Name of the slider when there is no visible label. */
  ariaLabel?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  accent?: 'emerald' | 'sky';
  compact?: boolean;
  onChange: (val: number) => void;
}

/**
 * High-contrast capsule track slider with inner dark circular handle.
 */
export function PillSlider({
  label,
  ariaLabel,
  value,
  min,
  max,
  step = 1,
  unit = '%',
  accent = 'emerald',
  compact = false,
  onChange,
}: PillSliderProps) {
  const pct = Math.max(0, Math.min(100, ((value - min) / Math.max(1, max - min)) * 100));
  const fillClass = accent === 'emerald' ? 'bg-brand-fill' : 'bg-sky-400';

  return (
    <div className={label ? 'space-y-2' : ''}>
      {label && (
        <div className="flex items-center justify-between text-sm">
          <span className="font-medium text-white">{label}</span>
          <span className="font-semibold text-white num">
            {value}
            {unit}
          </span>
        </div>
      )}
      <div
        className={`relative w-full select-none touch-none rounded-full bg-raised overflow-hidden ${
          compact ? 'h-8' : 'h-9'
        }`}
      >
        <div
          className={`pointer-events-none absolute inset-y-0 left-0 rounded-full ${fillClass}`}
          style={{ width: `max(34px, ${pct}%)` }}
        >
          <span
            className={`absolute right-1.5 top-1/2 -translate-y-1/2 rounded-full bg-surface shadow-sm ${
              compact ? 'h-5 w-5' : 'h-6 w-6'
            }`}
          />
        </div>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          aria-label={label || ariaLabel || 'Slider'}
          onChange={(e) => onChange(Number(e.target.value))}
          className="absolute inset-0 h-full w-full cursor-pointer touch-none opacity-0"
        />
      </div>
    </div>
  );
}

interface Id3CarIllustrationProps {
  bodyColor?: string;
  bikeRackMounted?: boolean;
  className?: string;
}

/**
 * Side view of a VW ID.3 (facing left) drawn to the real proportions: 4.26 m long, 1.57 m
 * high, 2.77 m wheelbase, 19" wheels (≈ 61 px per metre). Body colour comes from the
 * vehicle profile; shading is laid over it, so every paint colour gets the same light.
 */
export function Id3CarIllustration({
  bodyColor = '#9aa3a8',
  bikeRackMounted = false,
  className = 'w-40 h-20',
}: Id3CarIllustrationProps) {
  const uid = useId().replace(/:/g, '');
  const id = (name: string) => `${uid}-${name}`;
  const body =
    'M21 70 C20 62 24 57.5 33 55 L62 49.5 C70 48 74 47 78 44.5 L119 17.5 C124 14 131 12.5 140 12.5 L200 13.5 C224 14.5 240 16.5 253 20 L258 23.5 C265 34 272 46 276 56 L280 67 C281 77 281 88 278 95 L265 97 C264 81 254 70 240 70 C226 70 216 81 215.5 97 L95.5 97 C95 81 85 70 71 70 C57 70 47 81 46.5 97 L30 97 C24 95 21 88 21 78 Z';
  const wheel = (cx: number) => (
    <g key={cx}>
      <circle cx={cx} cy={86} r={21.5} fill="#0d0f12" />
      <circle cx={cx} cy={86} r={20.5} fill="none" stroke="#24282e" strokeWidth={1.2} />
      <circle cx={cx} cy={86} r={15} fill={`url(#${id('rim')})`} />
      {Array.from({ length: 10 }, (_, i) => {
        const a = (i * Math.PI) / 5;
        return (
          <line
            key={i}
            x1={cx + Math.cos(a) * 4}
            y1={86 + Math.sin(a) * 4}
            x2={cx + Math.cos(a + 0.18) * 14}
            y2={86 + Math.sin(a + 0.18) * 14}
            stroke="#1a1d22"
            strokeWidth={1.6}
            strokeLinecap="round"
          />
        );
      })}
      <circle cx={cx} cy={86} r={15} fill="none" stroke="#5b636d" strokeWidth={0.8} />
      <circle cx={cx} cy={86} r={3.6} fill="#2a2f36" stroke="#9aa3ad" strokeWidth={0.8} />
    </g>
  );

  return (
    <svg
      viewBox="0 0 300 118"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role="img"
      aria-label="Fahrzeug-Seitenansicht"
    >
      <defs>
        <linearGradient
          id={id('shade')}
          x1="0"
          y1="13"
          x2="0"
          y2="94"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.38" />
          <stop offset="0.42" stopColor="#ffffff" stopOpacity="0.08" />
          <stop offset="0.62" stopColor="#000000" stopOpacity="0.05" />
          <stop offset="1" stopColor="#000000" stopOpacity="0.42" />
        </linearGradient>
        <linearGradient
          id={id('length')}
          x1="22"
          y1="0"
          x2="280"
          y2="0"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.12" />
          <stop offset="0.5" stopColor="#ffffff" stopOpacity="0" />
          <stop offset="1" stopColor="#000000" stopOpacity="0.18" />
        </linearGradient>
        <linearGradient
          id={id('glass')}
          x1="90"
          y1="16"
          x2="250"
          y2="48"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0" stopColor="#3a4452" />
          <stop offset="0.35" stopColor="#151a21" />
          <stop offset="1" stopColor="#0a0c10" />
        </linearGradient>
        <radialGradient id={id('rim')} cx="0.4" cy="0.35" r="0.75">
          <stop offset="0" stopColor="#c7cdd4" />
          <stop offset="0.6" stopColor="#7d858f" />
          <stop offset="1" stopColor="#3c4249" />
        </radialGradient>
        <clipPath id={id('arch')}>
          <rect x="0" y="0" width="300" height="97" />
        </clipPath>
        <radialGradient id={id('shadow')} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#000000" stopOpacity="0.6" />
          <stop offset="1" stopColor="#000000" stopOpacity="0" />
        </radialGradient>
      </defs>

      <ellipse cx="151" cy="108" rx="138" ry="7" fill={`url(#${id('shadow')})`} />

      {bikeRackMounted && (
        <g stroke="#fbbf24" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M279 80 H292 V70" />
          <circle cx="286" cy="56" r="9" />
          <path d="M280 48 L287 39 L295 49" />
        </g>
      )}

      {/* Wheel arches seen through the body cut-outs */}
      <g clipPath={`url(#${id('arch')})`}>
        <circle cx="71" cy="86" r="24.5" fill="#0b0d10" />
        <circle cx="240" cy="86" r="24.5" fill="#0b0d10" />
      </g>

      {/* Body: paint, then light from above and along the car */}
      <path d={body} fill={bodyColor} />
      <path d={body} fill={`url(#${id('shade')})`} />
      <path d={body} fill={`url(#${id('length')})`} />

      {/* Black roof band with spoiler and the dark window graphic of the ID.3 */}
      <path
        d="M117 19 C123 14.5 131 12.5 140 12.5 L200 13.5 C224 14.5 240 16.5 253 20 L257.5 24 L241 24 C233 21 224 20 212 19.5 L141 19 C134 19 129 20 124 23 Z"
        fill="#121418"
      />
      <path
        d="M76.5 46.5 L120 20 C126 18.5 133 18.5 141 18.5 L212 19.5 C226 20 236 21.5 243 24.5 L256 26.5 C253 33 251 40 249 46 Z"
        fill="#0e1014"
      />
      <path
        d="M90 45 L124 24 C129 22 134 21.5 141 21.5 L168 21.5 L166 45 Z"
        fill={`url(#${id('glass')})`}
      />
      <path
        d="M172 21.5 L212 22 C224 22.5 231 24 236 26.5 L232 45 L170 45 Z"
        fill={`url(#${id('glass')})`}
      />
      <path
        d="M240 27.5 L252.5 28.8 C250.5 34 248.5 40 246.5 45 L236 45 Z"
        fill={`url(#${id('glass')})`}
      />
      {/* Window reflections */}
      <path d="M104 40 L128 25 L140 25 L116 40 Z" fill="#ffffff" opacity="0.07" />
      <path d="M182 40 L196 25 L206 25 L192 40 Z" fill="#ffffff" opacity="0.06" />

      {/* Shoulder highlight and lower crease */}
      <path
        d="M62 52 C120 50 190 49 268 51"
        stroke="#ffffff"
        strokeOpacity="0.35"
        strokeWidth="1.2"
      />
      <path
        d="M98 76 C150 74 190 74 214 75"
        stroke="#000000"
        strokeOpacity="0.18"
        strokeWidth="1.4"
      />

      {/* Door shut lines and flush handles */}
      <path
        d="M96 49 L97 88 M168 47 L168.5 88 M236 47 C234 60 230 68 226 72"
        stroke="#000000"
        strokeOpacity="0.28"
        strokeWidth="0.9"
      />
      <path
        d="M150 57 H160 M214 57 H223"
        stroke="#000000"
        strokeOpacity="0.35"
        strokeWidth="1.6"
        strokeLinecap="round"
      />

      {/* Mirror */}
      <path d="M94 44 C96 39 103 38 106 42 L104 47 C100 48 96 47 94 44 Z" fill="#121418" />

      {/* Lights: slim LED headlight with light strip, tail light */}
      <path d="M23 58 C30 55 44 52 58 50 L57 53 C45 55 32 58 24 61 Z" fill="#e8f4ff" />
      <path d="M23 58 C30 55 44 52 58 50" stroke="#ffffff" strokeWidth="0.8" opacity="0.9" />
      <path d="M262 49 L277 50.5 L278.5 56 L263 54 Z" fill="#d81e2f" />
      <path d="M264 51 L276 52.5" stroke="#ff6b78" strokeWidth="0.8" />

      {/* Bumpers and sill in dark trim */}
      <path
        d="M21 82 C22 90 25 95 30 97 L46.5 97 C46.8 92 48 87 50 84 L26 84 Z"
        fill="#15181d"
        opacity="0.85"
      />
      <path
        d="M95.5 97 L215.5 97 C215.7 94 216.3 91 217.3 88 L93.7 88 C94.7 91 95.3 94 95.5 97 Z"
        fill="#15181d"
        opacity="0.9"
      />
      <path
        d="M265 97 L278 95 C280 91 281 86 281 82 L262 84 C264 88 264.8 92 265 97 Z"
        fill="#15181d"
        opacity="0.85"
      />

      {wheel(71)}
      {wheel(240)}
    </svg>
  );
}
