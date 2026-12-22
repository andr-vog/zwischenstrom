import { Briefcase, Check, Home, MapPin, Star, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import type { SavedPlace } from '../../shared/types';
import { PlaceInput, type SelectedPlace } from './PlaceInput';

import type { PlaceEditorMode } from '../lib/places';
import { useDialog } from '../lib/useDialog';
export type { PlaceEditorMode } from '../lib/places';
interface PlaceEditorModalProps {
  mode: PlaceEditorMode;
  initialPlace?: SavedPlace | null;
  tomtomApiKey?: string;
  onSave: (place: SavedPlace) => void;
  onDelete?: () => void;
  onClose: () => void;
}

export function PlaceEditorModal({
  mode,
  initialPlace,
  tomtomApiKey,
  onSave,
  onDelete,
  onClose,
}: PlaceEditorModalProps) {
  const dialogRef = useDialog(onClose);
  const defaultName =
    mode === 'home' ? 'Zuhause' : mode === 'work' ? 'Arbeit' : (initialPlace?.label ?? '');

  const [name, setName] = useState(defaultName);
  const [selected, setSelected] = useState<SelectedPlace | null>(
    initialPlace
      ? {
          label: initialPlace.address || initialPlace.label,
          lat: initialPlace.lat,
          lng: initialPlace.lng,
        }
      : null,
  );

  const isEditing = Boolean(initialPlace?.id);
  const title =
    mode === 'home'
      ? isEditing
        ? 'Zuhause bearbeiten'
        : 'Zuhause festlegen'
      : mode === 'work'
        ? isEditing
          ? 'Arbeit bearbeiten'
          : 'Arbeit festlegen'
        : isEditing
          ? 'Favorit bearbeiten'
          : 'Neuer Favorit';

  const canSave = Boolean(selected && (mode !== 'favorite' || name.trim().length > 0));

  const handlePlaceChange = (p: SelectedPlace | null) => {
    setSelected(p);
    if (p && mode === 'favorite' && !name.trim()) {
      setName(p.label.split(',')[0].trim());
    }
  };

  const handleSubmit = () => {
    if (!selected) return;
    const cleanLabel =
      mode === 'home'
        ? 'Zuhause'
        : mode === 'work'
          ? 'Arbeit'
          : name.trim() || selected.label.split(',')[0].trim();

    onSave({
      id: initialPlace?.id || `${mode}-${Date.now()}`,
      label: cleanLabel,
      address: selected.label,
      lat: selected.lat,
      lng: selected.lng,
      tag: mode,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4 backdrop-blur-md">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Ort bearbeiten"
        tabIndex={-1}
        className="flex max-h-[calc(92dvh-env(safe-area-inset-top))] w-full max-w-md flex-col overflow-hidden rounded-t-[28px] sm:rounded-[28px] border border-white/10 bg-surface shadow-2xl"
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/5">
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-card-hover text-white hover:bg-raised transition cursor-pointer"
            title="Schließen"
            aria-label="Schließen"
          >
            <X aria-hidden="true" className="h-5 w-5" />
          </button>

          <h2 className="text-base font-bold text-white">{title}</h2>

          <button
            type="button"
            disabled={!canSave}
            onClick={handleSubmit}
            className={`flex h-10 w-10 items-center justify-center rounded-full transition cursor-pointer ${
              canSave
                ? 'bg-brand-fill text-on-brand-fill hover:bg-brand-fill-hover'
                : 'bg-card-hover text-slate-500 cursor-not-allowed'
            }`}
            title="Speichern"
            aria-label="Speichern"
          >
            <Check aria-hidden="true" className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto p-5 space-y-4">
          {/* Mode Info Banner */}
          <div className="flex items-center gap-3 rounded-2xl bg-card p-3.5">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                mode === 'home'
                  ? 'bg-brand-fill/15 text-brand'
                  : mode === 'work'
                    ? 'bg-sky-400/15 text-sky-400'
                    : 'bg-amber-400/15 text-amber-400'
              }`}
            >
              {mode === 'home' ? (
                <Home className="h-5 w-5" />
              ) : mode === 'work' ? (
                <Briefcase className="h-5 w-5" />
              ) : (
                <Star className="h-5 w-5 fill-current" />
              )}
            </div>
            <div className="min-w-0 text-xs text-slate-300 leading-relaxed">
              {mode === 'home' && (
                <>
                  <div className="font-bold text-white">Heimatadresse</div>
                  Wird als Standard-Startort und 1-Klick-Schnellziel auf dem Startbildschirm
                  genutzt.
                </>
              )}
              {mode === 'work' && (
                <>
                  <div className="font-bold text-white">Arbeitsadresse</div>
                  Direkt auf dem Startbildschirm und bei der Zielauswahl mit einem Tipp erreichbar.
                </>
              )}
              {mode === 'favorite' && (
                <>
                  <div className="font-bold text-white">Persönlicher Favorit</div>
                  Vergib einen eigenen Kurznamen (z. B. „Eltern“, „Gardasee“, „Wochenendhaus“).
                </>
              )}
            </div>
          </div>

          {/* Custom Name Input (Favorites only) */}
          {mode === 'favorite' && (
            <div className="space-y-1.5">
              <label
                htmlFor="place-editor-name"
                className="block px-1 text-xs font-semibold text-slate-300"
              >
                Name
              </label>
              <input
                id="place-editor-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="z. B. Eltern, Gardasee, Ferienhaus..."
                className="h-12 w-full rounded-2xl bg-card px-4 text-sm font-medium text-white placeholder-slate-400 outline-none ring-1 ring-white/5 focus:ring-brand/60 transition"
              />
            </div>
          )}

          {/* Address Picker */}
          <div className="space-y-1.5">
            <span className="block px-1 text-xs font-semibold text-slate-300">
              Adresse oder Ort suchen
            </span>
            <div className="rounded-2xl bg-card p-1.5 ring-1 ring-white/5 focus-within:ring-brand/60 transition">
              <PlaceInput
                placeholder={
                  mode === 'home'
                    ? 'Straße, Hausnummer, Ort eingeben...'
                    : mode === 'work'
                      ? 'Firmenadresse oder Ort eingeben...'
                      : 'Adresse, Stadt oder POI suchen...'
                }
                dotColor={mode === 'home' ? '#6ed684' : mode === 'work' ? '#38bdf8' : '#fbbf24'}
                value={selected}
                onChange={handlePlaceChange}
                tomtomApiKey={tomtomApiKey}
                allowGps
              />
            </div>
            {selected ? (
              <div className="flex items-center gap-1.5 px-1 text-[11px] text-brand num">
                <MapPin className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  Ausgewählt: {selected.label} ({selected.lat.toFixed(4)}, {selected.lng.toFixed(4)}
                  )
                </span>
              </div>
            ) : (
              <p className="px-1 text-[11px] text-slate-400">
                Wähle einen Treffer aus der Vorschlagsliste oder nutze das GPS-Symbol.
              </p>
            )}
          </div>

          {/* Primary Save + Optional Delete */}
          <div className="pt-2 space-y-2.5">
            <button
              type="button"
              disabled={!canSave}
              onClick={handleSubmit}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-inverse text-sm font-bold text-on-inverse hover:bg-inverse-hover disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
            >
              Speichern
            </button>

            {isEditing && onDelete && (
              <button
                type="button"
                onClick={() => {
                  onDelete();
                  onClose();
                }}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-full bg-rose-500/12 text-xs font-semibold text-rose-300 hover:bg-rose-500/20 transition cursor-pointer"
              >
                <Trash2 className="h-4 w-4" />
                {mode === 'home'
                  ? 'Heimatadresse entfernen'
                  : mode === 'work'
                    ? 'Arbeitsadresse entfernen'
                    : 'Favorit löschen'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
