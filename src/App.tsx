import { PlacesPanel } from './components/PlacesPanel';
import { ChevronDown, ChevronRight, ChevronUp, Loader2, Zap } from 'lucide-react';
import { LOGIN_PATH, SESSION_EXPIRED_MESSAGE } from './lib/apiClient';
import { formatDuration } from './lib/exportRoute';
import { recordProfileDeletion, recordRecentCleared, saveRecentPlaces } from './lib/storage';
import { useFields } from './state/planner';
import { usePlanner } from './features/usePlanner';
import { PlannerMap } from './panels/PlannerMap';
import { Toolbar } from './panels/Toolbar';
import { Dialogs } from './panels/Dialogs';
import { HomePanel } from './panels/HomePanel';
import { DestinationsPanel } from './panels/DestinationsPanel';
import { SavedPanel } from './panels/SavedPanel';
import { ResultPanel } from './panels/ResultPanel';
import { DrivePanel } from './panels/DrivePanel';
export default function App() {
  const planner = usePlanner();
  const {
    sheet,
    plan,
    planning,
    error,
    setError,
    stale,
    status,
    runPlan,
    socMessage,
    handleDeletePlace,
    applyPlaceAs,
    routeDirectlyTo,
    theme,
  } = planner;
  const mobileSheetExpanded = sheet.level > 0;
  const {
    homePlace,
    workPlace,
    favorites,
    recentPlaces,
    setRecentPlaces,
    setProfileDeletions,
    cardView,
    setCardView,
    placesReturnView,
    setPlaceEditor,
    panelOpen,
    setPanelOpen,
  } = useFields(
    'homePlace',
    'workPlace',
    'favorites',
    'recentPlaces',
    'setRecentPlaces',
    'setProfileDeletions',
    'cardView',
    'setCardView',
    'placesReturnView',
    'setPlaceEditor',
    'panelOpen',
    'setPanelOpen',
  );
  return (
    <div
      className="planner relative h-full w-full overflow-hidden bg-app text-slate-100"
      data-theme={theme}
      style={
        {
          '--map-inset':
            sheet.level === 0
              ? '76px'
              : sheet.level === 1
                ? 'calc(48dvh / var(--page-zoom, 1))'
                : 'calc(88dvh / var(--page-zoom, 1))',
        } as React.CSSProperties
      }
    >
      <PlannerMap planner={planner} />
      <Toolbar planner={planner} />
      {/* DESKTOP RE-OPEN FLOATING PILL */}
      {!panelOpen && (
        <button
          type="button"
          onClick={() => setPanelOpen(true)}
          className="hidden lg:flex fixed left-4 top-4 z-30 h-12 items-center gap-2.5 rounded-full border border-white/10 bg-surface/95 px-4 text-sm font-bold text-white shadow-2xl backdrop-blur-xl hover:bg-field transition cursor-pointer"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand-fill text-on-brand-fill">
            <Zap className="h-4 w-4 fill-current" />
          </span>
          <span>Zwischenstrom</span>
          <ChevronRight className="h-4 w-4 text-slate-400" />
        </button>
      )}

      {/* FLOATING PLANNER CARD (Desktop left) + BOTTOM SHEET (Mobile) */}
      <aside
        style={sheet.style}
        className={`fixed z-20 flex flex-col border border-white/10 bg-surface/96 shadow-2xl backdrop-blur-2xl transition-all duration-300
          inset-x-0 bottom-0 pb-[env(safe-area-inset-bottom)] lg:pb-0 rounded-t-[28px] lg:rounded-[28px] lg:inset-auto lg:left-4 lg:top-4 lg:max-h-[calc(100vh-32px)] lg:w-[412px]
          ${sheet.size}
          ${panelOpen ? 'lg:translate-x-0 lg:opacity-100' : 'lg:-translate-x-[440px] lg:opacity-0 lg:pointer-events-none'}
        `}
      >
        {/* Mobile Sheet Handle */}
        <button
          type="button"
          {...sheet.handle}
          className="flex touch-none shrink-0 lg:hidden w-full flex-col items-center px-4 pt-2.5 pb-2 text-left"
        >
          <span className="h-1 w-10 rounded-full bg-white/25 mb-2" />
          <div className="flex w-full items-center justify-between gap-2">
            {plan && cardView === 'result' && !mobileSheetExpanded ? (
              <div className="flex items-center gap-2 text-xs num">
                <span className="text-sm font-extrabold text-white">
                  {formatDuration(plan.summary.totalTripTimeMin)}
                </span>
                <span className="text-slate-300">{plan.summary.totalDistanceKm.toFixed(0)} km</span>
                <span className="rounded-full bg-brand-fill/20 px-2 py-0.5 font-bold text-brand">
                  {stale || planning || error
                    ? 'Prüfen'
                    : status === 'ready'
                      ? Math.round(plan.summary.arrivalSocPct) + '%'
                      : '⚠ Prüfen'}
                </span>
              </div>
            ) : (
              <span className="text-sm font-bold text-white">Zwischenstrom</span>
            )}
            <span className="flex items-center gap-1 rounded-full bg-card px-2.5 py-1 text-[11px] font-semibold text-slate-200">
              {mobileSheetExpanded ? (
                <>
                  {sheet.level === 1 ? 'Mehr' : 'Karte'} <ChevronDown className="h-3.5 w-3.5" />
                </>
              ) : (
                <>
                  Öffnen <ChevronUp className="h-3.5 w-3.5" />
                </>
              )}
            </span>
          </div>
        </button>

        {/* Scrollable Card Body */}
        <div
          ref={sheet.body}
          className={`flex-1 overflow-y-auto p-4 space-y-3.5 ${sheet.level === 0 ? 'hidden lg:block' : ''}`}
        >
          {socMessage && (
            <div role="status" className="text-sm text-amber-200">
              {socMessage}
            </div>
          )}
          {error && (
            <div
              role="alert"
              className="rounded-2xl border border-rose-500/40 bg-rose-500/15 p-3 text-sm text-rose-200"
            >
              {error}
              {error === SESSION_EXPIRED_MESSAGE && (
                <a href={LOGIN_PATH} className="block font-bold underline py-2">
                  Neu anmelden
                </a>
              )}
              <button
                type="button"
                className="block font-bold underline py-2"
                onClick={() => runPlan()}
              >
                Erneut versuchen
              </button>
              <button
                type="button"
                className="py-2"
                onClick={() => {
                  setError(null);
                  setCardView('destinations');
                }}
              >
                Eingaben bearbeiten
              </button>
            </div>
          )}
          {planning && cardView !== 'result' && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-2xl bg-brand-fill/12 px-3.5 py-2 text-xs font-semibold text-brand"
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
              <span>Route wird berechnet …</span>
            </div>
          )}

          {cardView === 'home' && <HomePanel planner={planner} />}
          {cardView === 'destinations' && <DestinationsPanel planner={planner} />}
          {cardView === 'saved' && <SavedPanel planner={planner} />}
          {cardView === 'result' && <ResultPanel planner={planner} />}
          {cardView === 'drive' && <DrivePanel planner={planner} />}
          {cardView === 'places' && (
            <PlacesPanel
              home={homePlace}
              work={workPlace}
              favorites={favorites}
              recent={recentPlaces}
              back={() => setCardView(placesReturnView)}
              edit={(mode, initialPlace) => setPlaceEditor({ mode, initialPlace })}
              removeFavorite={(id) => handleDeletePlace('favorite', id)}
              changeRecent={(items) => {
                const nowIso = new Date().toISOString();
                if (items.length === 0 && recentPlaces.length > 0) {
                  setProfileDeletions((prev) => recordRecentCleared(prev, nowIso));
                } else {
                  const keptIds = new Set(items.map((r) => r.id));
                  const removed = recentPlaces.filter((r) => !keptIds.has(r.id));
                  if (removed.length > 0) {
                    setProfileDeletions((prev) =>
                      removed.reduce(
                        (acc, r) => recordProfileDeletion(acc, 'recentPlaces', r.id, nowIso),
                        prev,
                      ),
                    );
                  }
                }
                setRecentPlaces(items);
                saveRecentPlaces(items);
              }}
              direct={routeDirectlyTo}
              select={(place, role) => applyPlaceAs(place, role, true)}
            />
          )}
        </div>
      </aside>
      <Dialogs planner={planner} />
    </div>
  );
}
