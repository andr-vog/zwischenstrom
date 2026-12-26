import { PlaceEditorModal } from '../components/PlaceEditorModal';
import { planningReading } from '../../shared/tracking';
import { PlanOptionsModal } from '../components/PlanOptionsModal';
import { SettingsModal } from '../components/SettingsModal';
import { VehicleModal } from '../components/VehicleModal';
import { saveActiveVehicleId, saveOcmKey, saveTomTomKey } from '../lib/storage';
import { useFields } from '../state/planner';
import { type Planner } from '../features/usePlanner';

export function Dialogs({
  planner,
}: {
  planner: Pick<
    Planner,
    | 'activeVehicle'
    | 'plan'
    | 'runPlan'
    | 'handleSavePlace'
    | 'handleDeletePlace'
    | 'updateVehicle'
    | 'removeVehicle'
    | 'resetVehicles'
  >;
}) {
  const {
    vehicles,
    setActiveVehicleId,
    options,
    setOptions,
    tomtomKey,
    setTomtomKey,
    ocmKey,
    setOcmKey,
    origin,
    destination,
    cardView,
    liveSocReading,
    placeEditor,
    setPlaceEditor,
    excludedChargerIds,
    setExcludedChargerIds,
    showVehicleModal,
    setShowVehicleModal,
    showSettingsModal,
    setShowSettingsModal,
    settingsInitialTab,
    setSettingsInitialTab,
    showPlanOptionsModal,
    setShowPlanOptionsModal,
    planOptionsSection,
    serverTomTomActive,
    serverOcmActive,
  } = useFields(
    'vehicles',
    'setActiveVehicleId',
    'options',
    'setOptions',
    'tomtomKey',
    'setTomtomKey',
    'ocmKey',
    'setOcmKey',
    'origin',
    'destination',
    'cardView',
    'liveSocReading',
    'placeEditor',
    'setPlaceEditor',
    'excludedChargerIds',
    'setExcludedChargerIds',
    'showVehicleModal',
    'setShowVehicleModal',
    'showSettingsModal',
    'setShowSettingsModal',
    'settingsInitialTab',
    'setSettingsInitialTab',
    'showPlanOptionsModal',
    'setShowPlanOptionsModal',
    'planOptionsSection',
    'serverTomTomActive',
    'serverOcmActive',
  );
  const {
    activeVehicle,
    plan,
    runPlan,
    handleSavePlace,
    handleDeletePlace,
    updateVehicle,
    removeVehicle,
    resetVehicles,
  } = planner;

  return (
    <>
      {showVehicleModal && (
        <VehicleModal
          vehicles={vehicles}
          activeVehicleId={activeVehicle.id}
          onSelectVehicle={(id) => {
            setActiveVehicleId(id);
            saveActiveVehicleId(id);
          }}
          onUpdateVehicle={updateVehicle}
          onRemoveVehicle={removeVehicle}
          onResetDefaults={resetVehicles}
          onClose={() => setShowVehicleModal(false)}
        />
      )}

      {/* Settings opened from plan options replace them on screen instead of stacking; the
          hidden plan options keep their draft and reappear when settings close. */}
      {showPlanOptionsModal && (
        <div hidden={showSettingsModal}>
          <PlanOptionsModal
            initialSection={planOptionsSection}
            options={options}
            liveSocPct={planningReading(liveSocReading, Date.now())?.socPct}
            excludedChargerCount={excludedChargerIds.length}
            onClearExcludedChargers={() => setExcludedChargerIds([])}
            onApply={(next) => {
              setOptions(next);
              if (cardView === 'result' && plan && origin && destination) {
                runPlan({ options: next });
              }
            }}
            onEditNetworks={() => {
              setSettingsInitialTab('networks');
              setShowSettingsModal(true);
            }}
            onClose={() => setShowPlanOptionsModal(false)}
          />
        </div>
      )}

      {placeEditor && (
        <PlaceEditorModal
          mode={placeEditor.mode}
          initialPlace={placeEditor.initialPlace}
          tomtomApiKey={tomtomKey}
          onSave={handleSavePlace}
          onDelete={
            placeEditor.initialPlace?.id || placeEditor.mode !== 'favorite'
              ? () => handleDeletePlace(placeEditor.mode, placeEditor.initialPlace?.id)
              : undefined
          }
          onClose={() => setPlaceEditor(null)}
        />
      )}

      {showSettingsModal && (
        <SettingsModal
          initialTab={settingsInitialTab}
          tomtomKey={tomtomKey}
          onSaveTomTomKey={(k) => {
            setTomtomKey(k);
            saveTomTomKey(k);
          }}
          ocmKey={ocmKey}
          onSaveOcmKey={(k) => {
            setOcmKey(k);
            saveOcmKey(k);
          }}
          serverTomTomActive={serverTomTomActive}
          serverOcmActive={serverOcmActive}
          options={options}
          onUpdateOptions={setOptions}
          onClose={() => setShowSettingsModal(false)}
        />
      )}
    </>
  );
}
