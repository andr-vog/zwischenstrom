import { RouteMap } from '../components/RouteMap';
import { useFields } from '../state/planner';
import { type Planner } from '../features/usePlanner';

export function PlannerMap({
  planner,
}: {
  planner: Pick<
    Planner,
    | 'sheet'
    | 'plan'
    | 'handleExcludeCharger'
    | 'handleLockCharger'
    | 'handleSelectAlternative'
    | 'isDriving'
    | 'theme'
  >;
}) {
  const { liveGpsPos, cardView, panelOpen } = useFields('liveGpsPos', 'cardView', 'panelOpen');
  const {
    sheet,
    plan,
    handleExcludeCharger,
    handleLockCharger,
    handleSelectAlternative,
    isDriving,
    theme,
  } = planner;

  return (
    <div className="absolute inset-0 z-0">
      <RouteMap
        plan={cardView === 'result' || cardView === 'drive' ? plan : null}
        theme={theme}
        sheetLevel={sheet.level}
        driving={isDriving}
        panelOpen={panelOpen}
        liveGpsPos={liveGpsPos}
        onExcludeCharger={isDriving ? undefined : handleExcludeCharger}
        onLockCharger={isDriving ? undefined : handleLockCharger}
        onSelectAlternative={isDriving ? undefined : handleSelectAlternative}
      />
    </div>
  );
}
