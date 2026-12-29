import { detourText, labelPoint } from '../lib/alternativeRoute';
import { isWideLayout, pageZoom } from '../lib/phoneZoom';
import maplibregl from 'maplibre-gl';
import {
  Flag,
  Loader2,
  LocateFixed,
  MapPin,
  Maximize2,
  Navigation,
  Plus,
  Star,
  X,
  Zap,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ChargerStation, RoutePlanResponse } from '../../shared/types';
import { apiFetch, readJson } from '../lib/apiClient';
import { escapeHtml } from '../lib/html';
import { useAreaChargers } from '../lib/useAreaChargers';
import { pinnedChargerId } from '../../shared/pinnedCharger';
import { useI18n } from '../lib/i18n';
import { expectedSoc, roadPoints } from '../../shared/tracking';
import { haversineDistanceM } from '../../shared/physics';

export type MapPinAction = 'destination' | 'waypoint' | 'origin' | 'favorite';

export interface MapSelectedPlace {
  lat: number;
  lng: number;
  label: string;
}

interface DroppedPinState {
  lat: number;
  lng: number;
  label: string;
  loading: boolean;
}

interface RouteMapProps {
  theme: 'light' | 'dark';
  sheetLevel: number;
  driving: boolean;
  plan: RoutePlanResponse | null;
  panelOpen?: boolean;
  liveGpsPos?: { lat: number; lng: number } | null;
  tomtomKey?: string;
  onExcludeCharger?: (chargerId: string) => void;
  onLockCharger?: (chargerId: string) => void;
  onSelectAlternative?: (altId: string) => void;
  onMapSelectPlace?: (place: MapSelectedPlace, action: MapPinAction) => void;
  onDragRouteWaypoint?: (pos: { lat: number; lng: number; insertIndex: number }) => void;
}

function getMapStyleUrl(theme: 'dark' | 'light'): string {
  return theme === 'dark'
    ? 'https://tiles.openfreemap.org/styles/dark'
    : 'https://tiles.openfreemap.org/styles/liberty';
}

function socToColor(soc: number): string {
  if (soc >= 45) return '#10b981'; // emerald
  if (soc >= 25) return '#38bdf8'; // sky
  if (soc >= 12) return '#f59e0b'; // amber
  return '#f43f5e'; // rose
}

function buildSocColoredGeoJson(plan: RoutePlanResponse) {
  const features: Array<{
    type: 'Feature';
    properties: { color: string; soc: number };
    geometry: { type: 'LineString'; coordinates: Array<[number, number]> };
  }> = [];

  const geom = plan.geometry;
  const road = roadPoints(plan);
  if (geom.length < 2) {
    return { type: 'FeatureCollection' as const, features };
  }

  const chunkCount = Math.min(60, Math.max(8, plan.profile.length - 1));
  const ptsPerChunk = Math.max(2, Math.ceil(geom.length / chunkCount));

  for (let i = 0; i < geom.length - 1; i += ptsPerChunk - 1) {
    const end = Math.min(geom.length, i + ptsPerChunk);
    const slice = geom.slice(i, end);
    if (slice.length < 2) continue;

    const km = road[Math.floor((i + end - 1) / 2)]?.km ?? 0;
    const soc = expectedSoc(plan.profile, km) ?? 50;

    features.push({
      type: 'Feature',
      properties: { color: socToColor(soc), soc },
      geometry: { type: 'LineString', coordinates: slice },
    });
  }

  return { type: 'FeatureCollection' as const, features };
}

/** The small pin of a charger that is not a stop yet, with the button to make it one. */
function chargerMarker(ch: ChargerStation, where: string, en: boolean, onPick?: () => void) {
  // MapLibre moves markers with `transform` on this element; a CSS transition here makes
  // pins slide around whenever the map pans (e.g. when a popup opens). Effects go inside.
  const el = markerElement(
    'w-3 h-3 rounded-full bg-slate-800/95 border-2 border-emerald-400/80 hover:scale-150 transition cursor-pointer shadow',
  );
  el.title = `${ch.name} (${ch.maxPowerKw} kW)`;

  const availHtml = ch.availability
    ? `<div class="mt-1 text-[11px] font-medium ${ch.availability.available > 0 ? 'text-emerald-400' : 'text-rose-400'}">Live: ${escapeHtml(ch.availability.available)}/${escapeHtml(ch.availability.total)} frei${ch.availability.stale ? ' (ältere Daten)' : ''}</div>`
    : '';

  const popupEl = document.createElement('div');
  popupEl.className = 'text-xs min-w-[190px]';
  popupEl.innerHTML = `
    <div class="font-semibold text-slate-100">${escapeHtml(ch.name)}</div>
    <div class="text-slate-300 mt-0.5">${escapeHtml(ch.operator)} • ${escapeHtml(ch.maxPowerKw)} kW CCS</div>
    <div class="text-slate-400">${escapeHtml(where)}</div>
    ${availHtml}
  `;

  if (onPick) {
    const btn = document.createElement('button');
    btn.className =
      'mt-2.5 w-full rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-500/40 px-2.5 py-1.5 text-xs font-semibold cursor-pointer';
    btn.textContent = en ? 'Plan as charging stop' : 'Als Ladestopp einplanen';
    btn.onclick = onPick;
    popupEl.appendChild(btn);
  }

  const popup = new maplibregl.Popup({ offset: 10 }).setDOMContent(popupEl);
  return new maplibregl.Marker({ element: el }).setLngLat([ch.lng, ch.lat]).setPopup(popup);
}

export function RouteMap({
  plan,
  theme,
  sheetLevel,
  driving,
  panelOpen = true,
  liveGpsPos = null,
  tomtomKey,
  onExcludeCharger,
  onLockCharger,
  onSelectAlternative,
  onMapSelectPlace,
  onDragRouteWaypoint,
}: RouteMapProps) {
  const { t, lang } = useI18n();
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const gpsMarkerRef = useRef<maplibregl.Marker | null>(null);
  const droppedPinMarkerRef = useRef<maplibregl.Marker | null>(null);
  const dragHandleMarkerRef = useRef<maplibregl.Marker | null>(null);
  const lastDragEndRef = useRef(0);
  const reverseAbortRef = useRef<AbortController | null>(null);
  const [following, setFollowing] = useState(true);
  const [offline, setOffline] = useState(false);
  const [retry, setRetry] = useState(0);
  const [showCorridorChargers, setShowCorridorChargers] = useState(true);
  const [styleVersion, setStyleVersion] = useState(0);
  const [droppedPin, setDroppedPin] = useState<DroppedPinState | null>(null);
  const [draggingRoute, setDraggingRoute] = useState(false);

  const areaChargers = useAreaChargers(
    mapRef,
    Boolean(plan && onLockCharger && showCorridorChargers),
  );

  const fitRouteBounds = (targetPlan: RoutePlanResponse | null) => {
    const map = mapRef.current;
    if (!map || !targetPlan || targetPlan.geometry.length < 2) return;
    const bounds = new maplibregl.LngLatBounds();
    // Alternatives can only be chosen when they are in view; while driving only the route counts.
    const others = driving ? [] : (targetPlan.alternatives ?? []);
    for (const { geometry } of [targetPlan, ...others]) {
      for (const [lng, lat] of geometry) bounds.extend([lng, lat]);
    }
    const isDesktop = isWideLayout();
    map.fitBounds(bounds, {
      padding: {
        top: 84,
        right: 72,
        bottom: isDesktop
          ? 72
          : sheetLevel === 1
            ? Math.round((window.innerHeight / pageZoom()) * 0.48) + 16
            : 108,
        left: isDesktop && panelOpen ? 448 : 64,
      },
      maxZoom: 12,
      duration: 700,
    });
  };

  // Latest props for map callbacks and popup buttons. The map effects deliberately run only
  // when the route or style changes; reading callbacks through this ref keeps them current
  // without rebuilding every marker on each GPS update or parent render.
  const latest = useRef({
    plan,
    driving,
    liveGpsPos,
    tomtomKey,
    lang,
    fitRouteBounds,
    onLockCharger,
    onExcludeCharger,
    onSelectAlternative,
    onMapSelectPlace,
    onDragRouteWaypoint,
  });
  latest.current = {
    plan,
    driving,
    liveGpsPos,
    tomtomKey,
    lang,
    fitRouteBounds,
    onLockCharger,
    onExcludeCharger,
    onSelectAlternative,
    onMapSelectPlace,
    onDragRouteWaypoint,
  };

  useEffect(() => {
    if (!containerRef.current) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: { version: 8, sources: {}, layers: [] },
      center: [13.85, 47.65],
      zoom: 6.5,
      attributionControl: { compact: true },
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'bottom-right');
    map.on('dragstart', () => setFollowing(false));
    map.on('style.load', () => setStyleVersion((v) => v + 1));

    // Click anywhere on empty map to drop an interactive destination/waypoint pin
    map.on('click', (e) => {
      if (latest.current.driving || !latest.current.onMapSelectPlace) return;
      if (Date.now() - lastDragEndRef.current < 250) return;
      const origTarget = e.originalEvent?.target as HTMLElement | null;
      if (origTarget?.closest('.maplibregl-marker, .maplibregl-popup, .maplibregl-ctrl')) return;

      const interactiveLayers = ['alt-routes-hit', 'route-drag-hit'].filter((id) =>
        Boolean(map.getLayer(id)),
      );
      if (interactiveLayers.length > 0) {
        const hit = map.queryRenderedFeatures(e.point, { layers: interactiveLayers });
        if (hit.length > 0) return;
      }

      const lat = e.lngLat.lat;
      const lng = e.lngLat.lng;
      const fallbackLabel = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
      setDroppedPin({ lat, lng, label: fallbackLabel, loading: true });

      reverseAbortRef.current?.abort();
      const ctrl = new AbortController();
      reverseAbortRef.current = ctrl;
      const headers: Record<string, string> = {};
      if (latest.current.tomtomKey) headers['x-tomtom-key'] = latest.current.tomtomKey;

      apiFetch(`/api/reverse-geocode?lat=${lat.toFixed(6)}&lng=${lng.toFixed(6)}`, {
        headers,
        signal: ctrl.signal,
      })
        .then((res) => readJson<{ ok: boolean; place?: { label?: string } }>(res))
        .then((data) => {
          if (ctrl.signal.aborted) return;
          setDroppedPin((cur) =>
            cur && cur.lat === lat && cur.lng === lng
              ? { ...cur, label: data.place?.label || fallbackLabel, loading: false }
              : cur,
          );
        })
        .catch(() => {
          if (ctrl.signal.aborted) return;
          setDroppedPin((cur) =>
            cur && cur.lat === lat && cur.lng === lng ? { ...cur, loading: false } : cur,
          );
        });
    });

    mapRef.current = map;

    return () => {
      reverseAbortRef.current?.abort();
      droppedPinMarkerRef.current?.remove();
      droppedPinMarkerRef.current = null;
      dragHandleMarkerRef.current?.remove();
      dragHandleMarkerRef.current = null;
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    let disposed = false;
    setOffline(false);
    fetch(getMapStyleUrl(theme), { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const style = await res.json();
        if (!style || style.version !== 8 || !style.sources || !Array.isArray(style.layers))
          throw new Error();
        if (!disposed) map.setStyle(style, { diff: false });
      })
      .catch(() => {
        if (disposed) return;
        setOffline(true);
        map.setStyle(
          {
            version: 8,
            sources: {},
            layers: [
              {
                id: 'empty',
                type: 'background',
                paint: { 'background-color': theme === 'dark' ? '#17232f' : '#e5edf1' },
              },
            ],
          },
          { diff: false },
        );
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      disposed = true;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [theme, retry]);

  useEffect(() => {
    const { driving: isDriving, fitRouteBounds: fit, plan: current } = latest.current;
    if (sheetLevel < 2 && !isDriving) fit(current);
  }, [sheetLevel, panelOpen]);

  useEffect(() => {
    setFollowing(true);
  }, [driving]);
  useEffect(() => {
    if (!liveGpsPos || !following || !driving) return;
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({
      center: [liveGpsPos.lng, liveGpsPos.lat],
      zoom: Math.max(13, map.getZoom()),
      padding: {
        top: 65,
        bottom: !isWideLayout()
          ? sheetLevel === 0
            ? 85
            : (window.innerHeight / pageZoom()) * 0.48
          : 30,
        left: isWideLayout() && panelOpen ? 430 : 0,
        right: 0,
      },
      duration: 600,
    });
  }, [liveGpsPos, following, driving, sheetLevel, panelOpen, styleVersion]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleVersion || !map.getStyle()) return;

    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    for (const id of [
      'drag-preview-layer',
      'route-drag-hit',
      'route-line',
      'route-casing',
      'route-glow',
      'alt-routes-hit',
      'alt-routes-line',
    ]) {
      if (map.getLayer(id)) map.removeLayer(id);
    }
    if (map.getSource('drag-preview-source')) map.removeSource('drag-preview-source');
    if (map.getSource('route-source')) map.removeSource('route-source');
    if (map.getSource('alt-routes-source')) map.removeSource('alt-routes-source');

    if (!plan || plan.geometry.length < 2) return;

    // Render alternative routes subtly underneath the active route
    if (plan.alternatives && plan.alternatives.length > 0) {
      const altFeatures = plan.alternatives
        .filter((a) => a.geometry.length >= 2)
        .map((a) => ({
          type: 'Feature' as const,
          properties: { altId: a.id, label: a.label },
          geometry: { type: 'LineString' as const, coordinates: a.geometry },
        }));

      if (altFeatures.length > 0) {
        map.addSource('alt-routes-source', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: altFeatures },
        });
        map.addLayer({
          id: 'alt-routes-line',
          type: 'line',
          source: 'alt-routes-source',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': '#94a3b8',
            'line-width': 4.5,
            'line-opacity': 0.55,
            'line-dasharray': [2, 1.5],
          },
        });
        // Wide invisible line, so a fingertip hits the route.
        map.addLayer({
          id: 'alt-routes-hit',
          type: 'line',
          source: 'alt-routes-source',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: { 'line-color': '#ffffff', 'line-width': 30, 'line-opacity': 0 },
        });
      }
    }

    const geojson = buildSocColoredGeoJson(plan);
    map.addSource('route-source', {
      type: 'geojson',
      data: geojson,
    });

    map.addLayer({
      id: 'route-glow',
      type: 'line',
      source: 'route-source',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': 13,
        'line-opacity': 0.2,
      },
    });

    map.addLayer({
      id: 'route-casing',
      type: 'line',
      source: 'route-source',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': '#020617',
        'line-width': 7.5,
        'line-opacity': 0.85,
      },
    });

    map.addLayer({
      id: 'route-line',
      type: 'line',
      source: 'route-source',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': 5,
        'line-opacity': 0.98,
      },
    });

    // Wide invisible hit layer + rubber-band preview for drag-route-to-shape
    map.addLayer({
      id: 'route-drag-hit',
      type: 'line',
      source: 'route-source',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': '#ffffff',
        'line-width': 20,
        'line-opacity': 0,
      },
    });

    map.addSource('drag-preview-source', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });
    map.addLayer({
      id: 'drag-preview-layer',
      type: 'line',
      source: 'drag-preview-source',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': '#c084fc',
        'line-width': 4,
        'line-opacity': 0.9,
        'line-dasharray': [2, 1.5],
      },
    });

    const createDotMarker = (
      lng: number,
      lat: number,
      bg: string,
      label: string,
      title: string,
    ) => {
      const el = document.createElement('div');
      el.className =
        'flex items-center justify-center w-8 h-8 rounded-full text-xs font-extrabold text-white shadow-xl border-2 border-slate-950 cursor-pointer ring-4 ring-black/20';
      el.style.backgroundColor = bg;
      el.textContent = label;
      const popup = new maplibregl.Popup({ offset: 16 }).setHTML(
        `<div class="text-xs"><div class="font-semibold text-slate-100">${escapeHtml(title)}</div></div>`,
      );
      const marker = new maplibregl.Marker({ element: el })
        .setLngLat([lng, lat])
        .setPopup(popup)
        .addTo(map);
      markersRef.current.push(marker);
    };

    const en = latest.current.lang === 'en';
    createDotMarker(
      plan.origin.lng,
      plan.origin.lat,
      '#10b981',
      'A',
      `${en ? 'Start' : 'Start'}: ${plan.origin.label} (${plan.summary.startSocPct}%)`,
    );
    createDotMarker(
      plan.destination.lng,
      plan.destination.lat,
      '#38bdf8',
      'B',
      `${en ? 'Destination' : 'Ziel'}: ${plan.destination.label}${
        plan.roundTrip
          ? en
            ? ' (Turnaround)'
            : ' (Wendepunkt)'
          : ` (${en ? 'Arrival' : 'Ankunft'} ~${Math.round(plan.summary.arrivalSocPct)}%)`
      }`,
    );

    (plan.waypoints ?? []).forEach((wp, idx) => {
      createDotMarker(
        wp.lng,
        wp.lat,
        '#a855f7',
        `${idx + 1}`,
        `${en ? 'Via stop' : 'Via-Stopp'} ${idx + 1}: ${wp.label}`,
      );
    });

    const plannedIds = new Set(plan.chargingStops.map((s) => s.station.id));

    if (showCorridorChargers) {
      for (const ch of plan.corridorChargers) {
        if (plannedIds.has(ch.id)) continue;
        markersRef.current.push(
          chargerMarker(
            ch,
            `km ${Math.round(ch.routeKm)} • ${ch.distanceFromRouteKm.toFixed(1)} km abseits`,
            latest.current.lang === 'en',
            latest.current.onLockCharger && (() => latest.current.onLockCharger?.(ch.id)),
          ).addTo(map),
        );
      }
    }

    // Prominent charging stop pins
    plan.chargingStops.forEach((stop, idx) => {
      const el = markerElement(
        'flex items-center gap-1 rounded-full bg-amber-400 text-slate-950 font-extrabold text-xs px-3 py-1.5 shadow-2xl border-2 border-slate-950 cursor-pointer hover:scale-105 transition ring-4 ring-amber-400/20',
      );
      el.firstElementChild!.innerHTML = `<span>⚡${idx + 1}</span><span>${Math.round(stop.chargeTimeMin)}m</span>`;

      const avail = stop.station.availability;
      const availBadge = avail
        ? `<span class="inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${
            avail.available > 0
              ? 'bg-emerald-500/20 text-emerald-300'
              : 'bg-rose-500/20 text-rose-300'
          }">Live: ${escapeHtml(avail.available)}/${escapeHtml(avail.total)} frei${avail.stale ? ' (älter)' : ''}</span>`
        : '';

      const popupEl = document.createElement('div');
      popupEl.className = 'text-xs w-[248px] max-w-full space-y-1.5';
      popupEl.innerHTML = `
        <div class="flex items-center justify-between gap-2 pr-5">
          <span class="font-bold text-amber-400">Ladestopp #${idx + 1}</span>
          ${availBadge}
        </div>
        <div class="font-bold text-white text-sm leading-snug">${escapeHtml(stop.station.name)}</div>
        <div class="text-slate-300">${escapeHtml(stop.station.operator)} • max. ${escapeHtml(stop.station.maxPowerKw)} kW</div>
        <div class="grid grid-cols-2 gap-2 pt-1 text-[11px]">
          <div class="min-w-0 rounded-xl bg-slate-800/90 px-2.5 py-1.5">
            <div class="text-slate-400">Akku</div>
            <div class="font-bold text-emerald-300">${Math.round(stop.arrivalSocPct)}% → ${Math.round(stop.departureSocPct)}%</div>
          </div>
          <div class="min-w-0 rounded-xl bg-slate-800/90 px-2.5 py-1.5">
            <div class="text-slate-400">Ladedauer</div>
            <div class="font-bold text-amber-300">~${Math.round(stop.chargeTimeMin)} Min</div>
          </div>
        </div>
      `;

      if (latest.current.onExcludeCharger) {
        const btn = document.createElement('button');
        btn.className =
          'mt-1 w-full rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-500/35 px-2.5 py-1.5 text-xs font-semibold cursor-pointer';
        btn.textContent = en
          ? 'Avoid this charger & replan'
          : 'Diesen Lader meiden & neu berechnen';
        btn.onclick = () => latest.current.onExcludeCharger?.(stop.station.id);
        popupEl.appendChild(btn);
      }

      // MapLibre caps popups at 240px by default, narrower than this content plus padding.
      const popup = new maplibregl.Popup({ offset: 16, maxWidth: '300px' }).setDOMContent(popupEl);
      const marker = new maplibregl.Marker({ element: el })
        .setLngLat([stop.station.lng, stop.station.lat])
        .setPopup(popup)
        .addTo(map);
      markersRef.current.push(marker);
    });

    if (!driving || !latest.current.liveGpsPos) latest.current.fitRouteBounds(plan);

    const cleanups: Array<() => void> = [];

    if (latest.current.onSelectAlternative && map.getLayer('alt-routes-hit')) {
      for (const alt of plan.alternatives ?? []) {
        const point = labelPoint(plan.geometry, alt.geometry);
        if (!point) continue;
        const el = markerElement(
          'rounded-full bg-slate-800 text-slate-100 font-bold text-xs px-3 py-2 shadow-2xl border-2 border-slate-400 whitespace-nowrap cursor-pointer hover:scale-105 transition',
        );
        el.firstElementChild!.textContent = detourText(plan.summary, alt.summary);
        const title = en ? 'Use this route' : 'Diese Route wählen';
        el.title = title;
        el.setAttribute('role', 'button');
        el.setAttribute('aria-label', `${title}: ${el.textContent}`);
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          latest.current.onSelectAlternative?.(alt.id);
        });
        markersRef.current.push(new maplibregl.Marker({ element: el }).setLngLat(point).addTo(map));
      }
      const select = (e: maplibregl.MapLayerMouseEvent) => {
        // Where both routes share the road, the tap belongs to the active one.
        if (map.queryRenderedFeatures(e.point, { layers: ['route-drag-hit'] }).length) return;
        const id = e.features?.[0]?.properties?.altId;
        if (id) latest.current.onSelectAlternative?.(id);
      };
      map.on('click', 'alt-routes-hit', select);
      cleanups.push(() => map.off('click', 'alt-routes-hit', select));
    }

    // Drag-route-to-shape: hover over active route line -> grab handle -> drag to insert waypoint
    if (!driving && latest.current.onDragRouteWaypoint && map.getLayer('route-drag-hit')) {
      const road = roadPoints(plan);
      const existingWps = plan.waypoints ?? [];
      const nearestRoadKm = (pt: { lat: number; lng: number }) => {
        let bestDist = Infinity;
        let bestKm = 0;
        for (const r of road) {
          const d = haversineDistanceM(pt, r);
          if (d < bestDist) {
            bestDist = d;
            bestKm = r.km;
          }
        }
        return bestKm;
      };
      const wpKms = existingWps.map((w) => nearestRoadKm(w));

      const ensureDragHandle = (lngLat: maplibregl.LngLatLike) => {
        if (!dragHandleMarkerRef.current) {
          const handleEl = document.createElement('div');
          handleEl.className =
            'pointer-events-none h-4 w-4 rounded-full bg-white border-[3px] border-violet-500 shadow-lg ring-4 ring-violet-500/30';
          dragHandleMarkerRef.current = new maplibregl.Marker({ element: handleEl })
            .setLngLat(lngLat)
            .addTo(map);
        } else {
          dragHandleMarkerRef.current.setLngLat(lngLat);
        }
      };

      const clearDragVisuals = () => {
        dragHandleMarkerRef.current?.remove();
        dragHandleMarkerRef.current = null;
        const preview = map.getSource('drag-preview-source') as
          maplibregl.GeoJSONSource | undefined;
        preview?.setData({ type: 'FeatureCollection', features: [] });
        map.getCanvas().style.cursor = '';
      };

      let isDragging = false;
      let startPx = { x: 0, y: 0 };
      let activeInsertIndex = 0;
      let prevAnchor: [number, number] = [plan.origin.lng, plan.origin.lat];
      let nextAnchor: [number, number] = [plan.destination.lng, plan.destination.lat];
      let lastLngLat: { lat: number; lng: number } | null = null;

      const onRouteHover = (e: maplibregl.MapLayerMouseEvent) => {
        if (isDragging) return;
        map.getCanvas().style.cursor = 'grab';
        ensureDragHandle(e.lngLat);
      };

      const onRouteLeave = () => {
        if (isDragging) return;
        dragHandleMarkerRef.current?.remove();
        dragHandleMarkerRef.current = null;
        map.getCanvas().style.cursor = '';
      };

      const onDragMove = (e: maplibregl.MapMouseEvent) => {
        if (!isDragging) return;
        lastLngLat = { lat: e.lngLat.lat, lng: e.lngLat.lng };
        ensureDragHandle(e.lngLat);
        const preview = map.getSource('drag-preview-source') as
          maplibregl.GeoJSONSource | undefined;
        preview?.setData({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: {},
              geometry: {
                type: 'LineString',
                coordinates: [prevAnchor, [e.lngLat.lng, e.lngLat.lat], nextAnchor],
              },
            },
          ],
        });
      };

      const finishDrag = (ev: MouseEvent) => {
        if (!isDragging) return;
        isDragging = false;
        setDraggingRoute(false);
        map.dragPan.enable();
        map.off('mousemove', onDragMove);
        window.removeEventListener('mouseup', finishDrag);
        clearDragVisuals();
        lastDragEndRef.current = Date.now();

        const movedPx = Math.hypot(ev.clientX - startPx.x, ev.clientY - startPx.y);
        if (movedPx >= 10 && lastLngLat) {
          latest.current.onDragRouteWaypoint?.({
            lat: lastLngLat.lat,
            lng: lastLngLat.lng,
            insertIndex: activeInsertIndex,
          });
        }
      };

      const onRouteDown = (e: maplibregl.MapLayerMouseEvent) => {
        if (e.originalEvent.button !== 0) return;
        e.preventDefault();
        isDragging = true;
        setDraggingRoute(true);
        startPx = { x: e.originalEvent.clientX, y: e.originalEvent.clientY };
        lastLngLat = { lat: e.lngLat.lat, lng: e.lngLat.lng };

        const km = nearestRoadKm({ lat: e.lngLat.lat, lng: e.lngLat.lng });
        let idx = wpKms.findIndex((wk) => km < wk);
        if (idx === -1) idx = existingWps.length;
        activeInsertIndex = idx;
        prevAnchor =
          idx > 0
            ? [existingWps[idx - 1].lng, existingWps[idx - 1].lat]
            : [plan.origin.lng, plan.origin.lat];
        nextAnchor =
          idx < existingWps.length
            ? [existingWps[idx].lng, existingWps[idx].lat]
            : [plan.destination.lng, plan.destination.lat];

        map.dragPan.disable();
        map.getCanvas().style.cursor = 'grabbing';
        ensureDragHandle(e.lngLat);
        map.on('mousemove', onDragMove);
        window.addEventListener('mouseup', finishDrag);
      };

      map.on('mousemove', 'route-drag-hit', onRouteHover);
      map.on('mouseleave', 'route-drag-hit', onRouteLeave);
      map.on('mousedown', 'route-drag-hit', onRouteDown);

      cleanups.push(() => {
        map.off('mousemove', 'route-drag-hit', onRouteHover);
        map.off('mouseleave', 'route-drag-hit', onRouteLeave);
        map.off('mousedown', 'route-drag-hit', onRouteDown);
        map.off('mousemove', onDragMove);
        window.removeEventListener('mouseup', finishDrag);
        if (isDragging) {
          map.dragPan.enable();
          setDraggingRoute(false);
        }
        clearDragVisuals();
      });
    }

    return () => {
      cleanups.forEach((fn) => fn());
    };
  }, [plan, showCorridorChargers, styleVersion, driving, lang]);

  // Zoomed in, every other fast charger in view can be picked as well: the route search only
  // shows a few per stretch.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !plan) return;
    const shown = [...plan.corridorChargers, ...plan.chargingStops.map((s) => s.station)];
    const markers = areaChargers
      .filter(
        (ch) => !shown.some((s) => s.operator === ch.operator && haversineDistanceM(s, ch) < 250),
      )
      .map((ch) =>
        chargerMarker(ch, ch.address ?? '', latest.current.lang === 'en', () =>
          latest.current.onLockCharger?.(pinnedChargerId(ch)),
        ).addTo(map),
      );
    return () => markers.forEach((m) => m.remove());
  }, [areaChargers, plan, lang]);

  // Clear dropped pin when entering drive mode
  useEffect(() => {
    if (driving) setDroppedPin(null);
  }, [driving]);

  // Sync dropped-pin marker on the map
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!droppedPin) {
      droppedPinMarkerRef.current?.remove();
      droppedPinMarkerRef.current = null;
      return;
    }
    if (!droppedPinMarkerRef.current) {
      const el = markerElement(
        'flex items-center justify-center w-8 h-8 rounded-full bg-brand-fill text-on-brand-fill shadow-2xl border-2 border-slate-950 ring-4 ring-brand/35 animate-bounce',
      );
      el.firstElementChild!.innerHTML = '📍';
      droppedPinMarkerRef.current = new maplibregl.Marker({ element: el })
        .setLngLat([droppedPin.lng, droppedPin.lat])
        .addTo(map);
    } else {
      droppedPinMarkerRef.current.setLngLat([droppedPin.lng, droppedPin.lat]);
    }
  }, [droppedPin]);

  // Live GPS Blue-Dot marker during Live Drive Mode
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!liveGpsPos) {
      if (gpsMarkerRef.current) {
        gpsMarkerRef.current.remove();
        gpsMarkerRef.current = null;
      }
      return;
    }

    if (!gpsMarkerRef.current) {
      const el = document.createElement('div');
      el.className =
        'w-5 h-5 rounded-full bg-sky-400 border-[3px] border-white shadow-2xl ring-8 ring-sky-400/30 animate-pulse';
      gpsMarkerRef.current = new maplibregl.Marker({ element: el })
        .setLngLat([liveGpsPos.lng, liveGpsPos.lat])
        .addTo(map);
    } else {
      gpsMarkerRef.current.setLngLat([liveGpsPos.lng, liveGpsPos.lat]);
    }
  }, [liveGpsPos]);

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="h-full w-full" />

      {/* Google's terms: its data on another map has to name it. */}
      {plan?.routingProvider === 'google' && (
        <div
          translate="no"
          // On a phone the map credits sit just above the sheet, so this goes one line above them.
          className="pointer-events-none absolute left-3 bottom-[calc(var(--map-inset,84px)+48px)] z-[5] rounded bg-white/85 px-1.5 py-0.5 text-[12px] text-[#5e5e5e] lg:bottom-auto lg:left-auto lg:right-4 lg:top-20"
        >
          Route: Google Maps
        </div>
      )}

      {offline && (
        <button
          type="button"
          onClick={() => setRetry((r) => r + 1)}
          className="absolute left-3 top-[56px] z-10 rounded-xl bg-slate-900 px-3 py-1.5 text-xs text-amber-200 shadow-lg sm:top-20 lg:left-auto lg:right-4"
        >
          {t('Karte fehlt · Neu laden', 'Map offline · Reload')}
        </button>
      )}
      <div
        className={`absolute right-4 top-20 lg:top-auto lg:bottom-40 z-10 flex-col gap-2 ${sheetLevel === 2 ? 'hidden lg:flex' : 'flex'}`}
      >
        {driving && (
          <button
            type="button"
            onClick={() => setFollowing((v) => !v)}
            aria-pressed={following}
            aria-label={t('GPS folgen', 'Follow GPS')}
            className="grid size-10 place-items-center rounded-xl bg-slate-900 aria-pressed:text-emerald-300"
          >
            <LocateFixed size={18} />
          </button>
        )}
        {plan && (
          <>
            <button
              type="button"
              onClick={() => setShowCorridorChargers((v) => !v)}
              className={`flex h-10 w-10 items-center justify-center rounded-xl border shadow-xl backdrop-blur-md transition cursor-pointer ${
                showCorridorChargers
                  ? 'border-emerald-500/60 bg-emerald-950/90 text-emerald-300'
                  : 'border-slate-700/80 bg-slate-900/90 text-slate-400 hover:text-slate-200'
              }`}
              title={t(
                `Korridor-Lader ein-/ausblenden (${plan.corridorChargers.length})`,
                `Toggle corridor chargers (${plan.corridorChargers.length})`,
              )}
            >
              <Zap className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setFollowing(false);
                fitRouteBounds(plan);
              }}
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-700/80 bg-slate-900/90 text-slate-200 shadow-xl backdrop-blur-md hover:bg-slate-800 transition cursor-pointer"
              title={t('Gesamte Route zentrieren', 'Fit entire route')}
            >
              <Maximize2 className="h-4 w-4" />
            </button>
          </>
        )}
      </div>

      {/* Live Drag-Route Banner */}
      {draggingRoute && (
        <div className="pointer-events-none absolute top-20 left-1/2 -translate-x-1/2 lg:left-[calc(50%+206px)] z-30 rounded-full border border-violet-400/50 bg-slate-950/92 px-4 py-2 text-xs font-semibold text-violet-200 shadow-2xl backdrop-blur-md">
          {t(
            'Loslassen, um Route über diesen Punkt zu ziehen',
            'Release to reshape route via this point',
          )}
        </div>
      )}

      {/* Click-on-Map Pin Floating Action Bar */}
      {droppedPin && onMapSelectPlace && !driving && (
        <div
          role="dialog"
          aria-label={t('Kartenpunkt', 'Map pin')}
          className={`fixed z-30 left-3 right-3 sm:left-auto sm:right-auto sm:w-[400px] sm:-translate-x-1/2 sm:left-1/2 ${
            panelOpen ? 'lg:left-[calc(50%+210px)]' : 'lg:left-1/2'
          } bottom-[calc(var(--map-inset,84px)+12px)] lg:bottom-14 rounded-2xl border border-white/15 bg-slate-950/95 p-3 shadow-2xl backdrop-blur-xl space-y-2.5`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2 min-w-0">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-brand-fill/15 text-brand">
                {droppedPin.loading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <MapPin className="h-4 w-4" />
                )}
              </span>
              <div className="min-w-0">
                <div className="truncate text-sm font-bold text-white">{droppedPin.label}</div>
                <div className="text-[11px] text-slate-400 num">
                  {droppedPin.lat.toFixed(4)}, {droppedPin.lng.toFixed(4)}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDroppedPin(null)}
              aria-label={t('Pin schließen', 'Dismiss pin')}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/8 text-slate-300 hover:bg-white/15 hover:text-white transition cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            <button
              type="button"
              onClick={() => {
                onMapSelectPlace(
                  { lat: droppedPin.lat, lng: droppedPin.lng, label: droppedPin.label },
                  'destination',
                );
                setDroppedPin(null);
              }}
              className="flex h-9 items-center justify-center gap-1.5 rounded-xl bg-brand-fill px-2.5 text-xs font-bold text-on-brand-fill hover:brightness-110 transition cursor-pointer"
            >
              <Flag className="h-3.5 w-3.5" />
              {t('Als Ziel', 'Destination')}
            </button>
            <button
              type="button"
              onClick={() => {
                onMapSelectPlace(
                  { lat: droppedPin.lat, lng: droppedPin.lng, label: droppedPin.label },
                  'waypoint',
                );
                setDroppedPin(null);
              }}
              className="flex h-9 items-center justify-center gap-1.5 rounded-xl bg-violet-500/20 border border-violet-400/35 px-2.5 text-xs font-semibold text-violet-200 hover:bg-violet-500/30 transition cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              {t('+ Stopp', '+ Stop')}
            </button>
            <button
              type="button"
              onClick={() => {
                onMapSelectPlace(
                  { lat: droppedPin.lat, lng: droppedPin.lng, label: droppedPin.label },
                  'origin',
                );
                setDroppedPin(null);
              }}
              className="flex h-9 items-center justify-center gap-1.5 rounded-xl bg-white/10 px-2.5 text-xs font-semibold text-slate-100 hover:bg-white/15 transition cursor-pointer"
            >
              <Navigation className="h-3.5 w-3.5 text-emerald-400" />
              {t('Als Start', 'Start')}
            </button>
            <button
              type="button"
              onClick={() => {
                onMapSelectPlace(
                  { lat: droppedPin.lat, lng: droppedPin.lng, label: droppedPin.label },
                  'favorite',
                );
                setDroppedPin(null);
              }}
              className="flex h-9 items-center justify-center gap-1.5 rounded-xl bg-amber-400/15 border border-amber-400/30 px-2.5 text-xs font-semibold text-amber-200 hover:bg-amber-400/25 transition cursor-pointer"
            >
              <Star className="h-3.5 w-3.5" />
              {t('Favorit', 'Favorite')}
            </button>
          </div>
        </div>
      )}

      {/* Subtle Floating SoC Legend (Bottom Center-Right, clear of floating sidebar) */}
      {plan && (
        <div className="pointer-events-none absolute bottom-4 right-16 z-10 hidden md:flex items-center gap-3 rounded-full border border-slate-700/70 bg-slate-950/85 px-3.5 py-1.5 text-[11px] font-medium text-slate-200 shadow-lg backdrop-blur-md">
          <span className="text-slate-400">SoC</span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-emerald-500" /> &gt;45%
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-sky-400" /> 25–45%
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-amber-500" /> 12–25%
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-rose-500" /> &lt;12%
          </span>
          {!driving && onDragRouteWaypoint && (
            <span className="border-l border-slate-700/80 pl-2.5 text-slate-400">
              {t('Route ziehen = Zwischenstopp', 'Drag route = waypoint')}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Marker root for MapLibre. MapLibre positions it via `transform`, so it must not carry
 * transitions or transforms of its own; the visible pin is the inner element.
 */
function markerElement(pinClassName: string): HTMLDivElement {
  const el = document.createElement('div');
  const pin = document.createElement('div');
  pin.className = pinClassName;
  el.appendChild(pin);
  return el;
}
