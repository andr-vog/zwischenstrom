/** Shorter screen side in CSS px below which a touch device counts as a phone. */
const PHONE_MAX_PX = 600;
/** Browser width against screen width from which the page counts as laid out for a desktop. */
const DESKTOP_LAYOUT_RATIO = 1.3;

/**
 * Chrome on Android ignores the viewport meta tag while "Desktop site" is on for a site and lays
 * the page out about 980 px wide, also in the installed app. Returns the factor that brings the
 * page back to phone size, or 1 when nothing needs to change.
 */
export function phoneZoom(params: {
  innerWidth: number;
  screenWidth: number;
  screenHeight: number;
  touchPoints: number;
}): number {
  const { innerWidth, screenWidth, screenHeight, touchPoints } = params;
  const shortSide = Math.min(screenWidth, screenHeight);
  if (touchPoints === 0 || shortSide <= 0 || shortSide >= PHONE_MAX_PX) return 1;
  const ratio = innerWidth / screenWidth;
  return ratio >= DESKTOP_LAYOUT_RATIO ? ratio : 1;
}

let current = 1;

/** Factor in use: divide sizes in browser px by it to get px inside the page. */
export const pageZoom = () => current;

/** True when the wide layout with the panel beside the map is shown (Tailwind's lg). */
export const isWideLayout = () => current === 1 && window.innerWidth >= 1024;

function apply() {
  current = phoneZoom({
    innerWidth: window.innerWidth,
    screenWidth: window.screen.width,
    screenHeight: window.screen.height,
    touchPoints: navigator.maxTouchPoints,
  });
  const root = document.documentElement;
  const zoomed = current !== 1;
  root.toggleAttribute('data-phone-zoom', zoomed);
  root.style.setProperty('zoom', zoomed ? String(current) : '');
  // Viewport units grow with the zoom as well, so heights in dvh are divided by this value.
  root.style.setProperty('--page-zoom', zoomed ? String(current) : '');
}

export function installPhoneZoom() {
  apply();
  window.addEventListener('resize', apply);
}
