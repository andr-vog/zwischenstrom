import { useRef } from 'react';
import { RouteMap, type MapPinAction, type MapSelectedPlace } from '../components/RouteMap';
import { apiFetch, readJson } from '../lib/apiClient';
import { useFields } from '../state/planner';
import { type Planner } from '../features/usePlanner';

export function PlannerMap({
  planner,
}: {
  planner: Pick<
    Planner,
    | 'sheet'
    | 'plan'
    | 'runPlan'
    | 'routeDirectlyTo'
    | 'applyPlaceAs'
    | 'handleStarPlace'
    | 'handleExcludeCharger'
    | 'handleLockCharger'
    | 'handleSelectAlternative'
    | 'isDriving'
    | 'theme'
  >;
}) {
  const {
    liveGpsPos,
    cardView,
    panelOpen,
    origin,
    destination,
    waypoints,
    setWaypoints,
    setCardView,
    setPanelOpen,
    tomtomKey,
    options,
  } = useFields(
    'liveGpsPos',
    'cardView',
    'panelOpen',
    'origin',
    'destination',
    'waypoints',
    'setWaypoints',
    'setCardView',
    'setPanelOpen',
    'tomtomKey',
    'options',
  );
  const {
    sheet,
    plan,
    runPlan,
    routeDirectlyTo,
    applyPlaceAs,
    handleStarPlace,
    handleExcludeCharger,
    handleLockCharger,
    handleSelectAlternative,
    isDriving,
    theme,
  } = planner;
  const dragAbortRef = useRef<AbortController | null>(null);

  const handleMapSelectPlace = (place: MapSelectedPlace, action: MapPinAction) => {
    setPanelOpen(true);
    if (action === 'destination') {
      routeDirectlyTo(place);
      return;
    }
    if (action === 'origin') {
      applyPlaceAs(place, 'origin', !destination);
      if (destination && cardView === 'result') {
        void runPlan({ origin: place });
      }
      return;
    }
    if (action === 'favorite') {
      handleStarPlace(place);
      return;
    }
    // action === 'waypoint'
    const cleanWps = waypoints.filter((w): w is NonNullable<typeof w> => Boolean(w));
    const nextWps = cleanWps.length < 4 ? [...cleanWps, place] : [...cleanWps.slice(0, 3), place];
    setWaypoints(nextWps);
    if (origin && destination) {
      void runPlan({ waypoints: nextWps });
    } else {
      setCardView('destinations');
    }
  };

  const handleDragRouteWaypoint = async ({
    lat,
    lng,
    insertIndex,
  }: {
    lat: number;
    lng: number;
    insertIndex: number;
  }) => {
    dragAbortRef.current?.abort();
    const ctrl = new AbortController();
    dragAbortRef.current = ctrl;

    let label = `Via ${lat.toFixed(3)}, ${lng.toFixed(3)}`;
    try {
      const timer = setTimeout(() => ctrl.abort(), 1400);
      // Do NOT send x-tomtom-key here — reverse-geocoding uses free OSM (Photon/Nominatim) so
      // dragging the route never burns TomTom's 5 QPS quota right before route recalculation.
      const res = await apiFetch(
        `/api/reverse-geocode?lat=${lat.toFixed(6)}&lng=${lng.toFixed(6)}`,
        { signal: ctrl.signal },
      );
      clearTimeout(timer);
      const data = await readJson<{ ok: boolean; place?: { label?: string } }>(res);
      if (data.place?.label) label = data.place.label;
    } catch {
      if (dragAbortRef.current !== ctrl) return;
      // Keep coordinate label if reverse-geocoding is slow or offline
    }
    if (dragAbortRef.current !== ctrl) return;

    const draggedPlace = { lat, lng, label };
    const cleanWps = waypoints.filter((w): w is NonNullable<typeof w> => Boolean(w));
    const clampedIdx = Math.max(0, Math.min(insertIndex, cleanWps.length));
    let nextWps: MapSelectedPlace[];
    if (cleanWps.length < 4) {
      nextWps = [...cleanWps.slice(0, clampedIdx), draggedPlace, ...cleanWps.slice(clampedIdx)];
    } else {
      const replaceIdx = Math.min(clampedIdx, cleanWps.length - 1);
      nextWps = cleanWps.map((w, i) => (i === replaceIdx ? draggedPlace : w));
    }
    setWaypoints(nextWps);
    void runPlan({ waypoints: nextWps });
  };

  return (
    <div className="absolute inset-0 z-0">
      <RouteMap
        plan={cardView === 'result' || cardView === 'drive' ? plan : null}
        theme={theme}
        sheetLevel={sheet.level}
        driving={isDriving}
        panelOpen={panelOpen}
        liveGpsPos={liveGpsPos}
        tomtomKey={tomtomKey}
        showCosts={options.showCosts}
        onExcludeCharger={isDriving ? undefined : handleExcludeCharger}
        onLockCharger={isDriving ? undefined : handleLockCharger}
        onSelectAlternative={isDriving ? undefined : (id) => handleSelectAlternative(id, false)}
        onMapSelectPlace={isDriving ? undefined : handleMapSelectPlace}
        onDragRouteWaypoint={isDriving ? undefined : handleDragRouteWaypoint}
      />
    </div>
  );
}
