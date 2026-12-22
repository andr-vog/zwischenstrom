import { useSyncExternalStore } from 'react';

/**
 * Own vehicle photos. Kept per vehicle on this device only: they are not part of the synced
 * profile, which travels with every route request, and a photo may show the number plate.
 */
const KEY_PREFIX = 'sbrp_vehicle_photo_v1:';
const CHANGE_EVENT = 'sbrp-vehicle-photo';
/** Output size limit; the card shows the photo at about 180 × 72 CSS px. */
const MAX_W = 520;
const MAX_H = 260;

export function loadVehiclePhoto(vehicleId: string): string | null {
  try {
    return localStorage.getItem(KEY_PREFIX + vehicleId);
  } catch {
    return null;
  }
}

/** Stores or removes the photo; false when the browser storage is full. */
export function saveVehiclePhoto(vehicleId: string, dataUrl: string | null): boolean {
  try {
    if (dataUrl) localStorage.setItem(KEY_PREFIX + vehicleId, dataUrl);
    else localStorage.removeItem(KEY_PREFIX + vehicleId);
  } catch {
    return false;
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
  return true;
}

function subscribe(onChange: () => void) {
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

export function useVehiclePhoto(vehicleId: string): string | null {
  return useSyncExternalStore(
    subscribe,
    () => loadVehiclePhoto(vehicleId),
    () => null,
  );
}

/**
 * Makes a light, uniform background transparent: flood fill from the image border over
 * pixels close to the corner colour, so light paint inside the car stays. Pixels near the
 * tolerance get partial alpha for a soft edge. Returns false when the border is not a plain
 * light background (photos with a real scene stay as they are).
 */
export function removeBackground(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  tolerance = 38,
): boolean {
  const at = (x: number, y: number) => (y * width + x) * 4;
  const corners = [at(0, 0), at(width - 1, 0), at(0, height - 1), at(width - 1, height - 1)];
  const bg = [0, 1, 2].map((c) => corners.reduce((s, i) => s + data[i + c], 0) / 4);
  if (Math.min(...bg) < 200) return false;
  const dist = (i: number) =>
    Math.max(
      Math.abs(data[i] - bg[0]),
      Math.abs(data[i + 1] - bg[1]),
      Math.abs(data[i + 2] - bg[2]),
    );

  const seen = new Uint8Array(width * height);
  const stack: number[] = [];
  for (let x = 0; x < width; x++) stack.push(x, (height - 1) * width + x);
  for (let y = 0; y < height; y++) stack.push(y * width, y * width + width - 1);
  let cleared = 0;
  while (stack.length) {
    const p = stack.pop()!;
    if (seen[p]) continue;
    seen[p] = 1;
    const i = p * 4;
    const d = dist(i);
    if (d > tolerance) continue;
    // Fully clear close to the background colour, fade out towards the tolerance.
    const soft = tolerance * 0.6;
    const alpha = d <= soft ? 0 : (d - soft) / (tolerance - soft);
    data[i + 3] = Math.round(255 * alpha);
    if (alpha > 0) {
      // Remove the background colour mixed into edge and shadow pixels, so they do not
      // show as a light halo on dark cards.
      for (let c = 0; c < 3; c++) {
        data[i + c] = Math.max(0, Math.min(255, (data[i + c] - bg[c] * (1 - alpha)) / alpha));
      }
    }
    cleared++;
    const x = p % width;
    const y = (p - x) / width;
    if (x > 0) stack.push(p - 1);
    if (x < width - 1) stack.push(p + 1);
    if (y > 0) stack.push(p - width);
    if (y < height - 1) stack.push(p + width);
  }
  return cleared > width * height * 0.1;
}

/** Bounding box of pixels with alpha above `minAlpha`, or null for an empty image. */
export function opaqueBounds(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  minAlpha = 24,
): { x: number; y: number; w: number; h: number } | null {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > minAlpha) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/**
 * Turns an uploaded image into a small transparent cut-out of the car: background removed
 * (when it is plain and light), trimmed to the car, scaled to fit MAX_W × MAX_H, as WebP
 * (PNG where WebP encoding is unsupported).
 */
export async function prepareVehiclePhoto(file: Blob): Promise<string> {
  const bitmap = await createImageBitmap(file);
  // Work on a moderate size: enough detail, fast flood fill.
  const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const work = document.createElement('canvas');
  work.width = w;
  work.height = h;
  const ctx = work.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Bildbearbeitung wird von diesem Browser nicht unterstützt.');
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();

  const image = ctx.getImageData(0, 0, w, h);
  removeBackground(image.data, w, h);
  ctx.putImageData(image, 0, 0);
  const box = opaqueBounds(image.data, w, h) ?? { x: 0, y: 0, w, h };

  const fit = Math.min(1, MAX_W / box.w, MAX_H / box.h);
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(box.w * fit));
  out.height = Math.max(1, Math.round(box.h * fit));
  const octx = out.getContext('2d');
  if (!octx) throw new Error('Bildbearbeitung wird von diesem Browser nicht unterstützt.');
  octx.imageSmoothingQuality = 'high';
  octx.drawImage(work, box.x, box.y, box.w, box.h, 0, 0, out.width, out.height);
  const webp = out.toDataURL('image/webp', 0.86);
  return webp.startsWith('data:image/webp') ? webp : out.toDataURL('image/png');
}
