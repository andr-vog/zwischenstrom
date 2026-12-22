import { useAppearance } from '../lib/useAppearance';
import { useSheet } from '../lib/useSheet';
import { useFields } from '../state/planner';
import { useTelemetry } from './telemetry';
import { usePlanning } from './planning';
import { usePlaces } from './places';
import { useTripActions } from './trip';
import { useProfileSync } from './profile';
export function usePlanner() {
  const {
    cardView,
    options,
    tomtomKey,
    serverTomTomActive,
    setPlanOptionsSection,
    setShowPlanOptionsModal,
  } = useFields(
    'cardView',
    'options',
    'tomtomKey',
    'serverTomTomActive',
    'setPlanOptionsSection',
    'setShowPlanOptionsModal',
  );
  const sheet = useSheet(cardView);
  const planning = usePlanning(sheet);
  const profileSync = useProfileSync(planning.runPlan);
  const telemetry = useTelemetry();
  const places = usePlaces(planning);
  const trip = useTripActions(planning);
  const appearance = useAppearance();
  const openOptions = (sec: 'routing' | 'charging' = 'routing') => {
    setPlanOptionsSection(sec);
    setShowPlanOptionsModal(true);
  };

  const hasTomTom = Boolean(tomtomKey || serverTomTomActive);
  const activeAvoidCount = [
    options.avoid.tolls,
    options.avoid.highways,
    options.avoid.ferriesAndCarTrains,
    options.avoid.borders,
  ].filter(Boolean).length;

  return {
    sheet,
    ...planning,
    ...profileSync,
    ...telemetry,
    ...places,
    ...trip,
    ...appearance,
    openOptions,
    hasTomTom,
    activeAvoidCount,
  };
}
export type Planner = ReturnType<typeof usePlanner>;
