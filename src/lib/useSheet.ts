import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';

const sizes = ['max-h-[76px]', 'max-h-[48dvh]', 'max-h-[88dvh]'];
const COLLAPSED_PX = 76;
/** Snap heights in px for the three sheet levels. */
function snapHeights(): number[] {
  const vh = window.innerHeight;
  return [COLLAPSED_PX, vh * 0.48, vh * 0.88];
}
/** Flick speed (px/ms) above which the sheet moves one level in the flick direction. */
const FLICK_VELOCITY = 0.5;

/** Picks the level after a drag: a flick moves one step, otherwise the nearest snap height. */
export function settleLevel(params: {
  level: number;
  heightPx: number;
  velocityPxPerMs: number;
  snaps: number[];
}): number {
  const { level, heightPx, velocityPxPerMs, snaps } = params;
  if (Math.abs(velocityPxPerMs) >= FLICK_VELOCITY) {
    return Math.max(0, Math.min(snaps.length - 1, level + Math.sign(velocityPxPerMs)));
  }
  let best = 0;
  for (let i = 1; i < snaps.length; i++) {
    if (Math.abs(snaps[i] - heightPx) < Math.abs(snaps[best] - heightPx)) best = i;
  }
  return best;
}

export function useSheet(view: string) {
  const [level, setLevel] = useState(1);
  const [dragHeight, setDragHeight] = useState<number | null>(null);
  const drag = useRef<{
    startY: number;
    startHeight: number;
    lastY: number;
    lastT: number;
    v: number;
  } | null>(null);
  const moved = useRef(false);
  const body = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setLevel(view === 'home' ? 1 : 2);
    body.current?.scrollTo(0, 0);
  }, [view]);

  // While dragging the sheet follows the finger; afterwards it snaps via the CSS classes.
  const style: CSSProperties | undefined =
    dragHeight === null
      ? undefined
      : { maxHeight: dragHeight, height: dragHeight, transition: 'none' };

  return {
    body,
    size: sizes[level],
    style,
    level,
    setLevel,
    handle: {
      'aria-label': 'Ansicht ändern. Nach oben oder unten ziehen',
      'aria-expanded': level > 0,
      onPointerDown(e: PointerEvent<HTMLButtonElement>) {
        e.currentTarget.setPointerCapture(e.pointerId);
        const sheetEl = e.currentTarget.parentElement;
        drag.current = {
          startY: e.clientY,
          startHeight: sheetEl?.getBoundingClientRect().height ?? snapHeights()[level],
          lastY: e.clientY,
          lastT: e.timeStamp,
          v: 0,
        };
        moved.current = false;
      },
      onPointerMove(e: PointerEvent<HTMLButtonElement>) {
        const d = drag.current;
        if (!d) return;
        const dy = d.startY - e.clientY;
        if (!moved.current && Math.abs(dy) < 6) return;
        moved.current = true;
        const dt = Math.max(1, e.timeStamp - d.lastT);
        d.v = (d.lastY - e.clientY) / dt;
        d.lastY = e.clientY;
        d.lastT = e.timeStamp;
        const snaps = snapHeights();
        setDragHeight(Math.max(COLLAPSED_PX, Math.min(snaps[2], d.startHeight + dy)));
      },
      onPointerCancel() {
        drag.current = null;
        setDragHeight(null);
      },
      onPointerUp(e: PointerEvent<HTMLButtonElement>) {
        const d = drag.current;
        drag.current = null;
        if (!d) return;
        if (moved.current) {
          const height = d.startHeight + (d.startY - e.clientY);
          setLevel(
            settleLevel({ level, heightPx: height, velocityPxPerMs: d.v, snaps: snapHeights() }),
          );
        }
        setDragHeight(null);
      },
      onClick(e: React.MouseEvent) {
        if (e.detail === 0 || !moved.current) setLevel(level === 2 ? 0 : level + 1);
      },
    },
  };
}
