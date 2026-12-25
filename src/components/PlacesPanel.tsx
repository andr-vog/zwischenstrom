import { ArrowLeft, Briefcase, Clock, Home, Pencil, Plus, Star, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { RecentPlace, SavedPlace } from '../../shared/types';
import { useI18n } from '../lib/i18n';
import type { PlaceEditorMode } from './PlaceEditorModal';

interface Props {
  home: SavedPlace | null;
  work: SavedPlace | null;
  favorites: SavedPlace[];
  recent: RecentPlace[];
  back: () => void;
  edit: (mode: PlaceEditorMode, place: SavedPlace | null) => void;
  removeFavorite: (id: string) => void;
  changeRecent: (recent: RecentPlace[]) => void;
  direct: (place: SavedPlace) => void;
  select: (place: SavedPlace, role: 'origin' | 'destination') => void;
}

export function PlacesPanel({
  home,
  work,
  favorites,
  recent,
  back,
  edit,
  removeFavorite,
  changeRecent,
  direct,
  select,
}: Props) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [confirm, setConfirm] = useState('');
  const matches = (p: SavedPlace) =>
    [p.label, p.address]
      .join(' ')
      .toLocaleLowerCase('de-DE')
      .includes(query.trim().toLocaleLowerCase('de-DE'));
  function row(kind: PlaceEditorMode | 'recent', place: SavedPlace | null) {
    const Icon = { home: Home, work: Briefcase, favorite: Star, recent: Clock }[kind];
    const label =
      kind === 'home' ? t('Zuhause', 'Home') : kind === 'work' ? t('Arbeit', 'Work') : place?.label;
    const secondary = place?.address || place?.label;
    const key = kind + '-' + place?.id;
    const isRecent = kind === 'recent';
    const deletable = kind === 'favorite' || isRecent;
    return (
      <article key={key} className="space-y-2 rounded-2xl bg-card p-3">
        <div className="flex items-center gap-2">
          <Icon size={18} className={kind === 'favorite' ? 'text-amber-300' : 'text-emerald-300'} />
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-sm font-bold">{label}</h3>
            {secondary && secondary !== label && (
              <p className="truncate text-xs text-slate-400">{secondary}</p>
            )}
          </div>
          <button
            type="button"
            className="flex h-10 min-w-10 items-center justify-center gap-1 text-sm text-slate-200"
            aria-label={
              isRecent
                ? label + ' als Favorit speichern'
                : label + (place ? ' bearbeiten' : ' festlegen')
            }
            onClick={() =>
              isRecent && place
                ? edit('favorite', { ...place, id: '', tag: 'favorite' })
                : edit(kind === 'recent' ? 'favorite' : kind, place)
            }
          >
            {isRecent ? (
              <Star size={17} />
            ) : place ? (
              <Pencil size={16} />
            ) : (
              <>
                <Plus size={16} /> {t('Festlegen', 'Set')}
              </>
            )}
          </button>
          {deletable && place && (
            <button
              type="button"
              className="grid size-10 place-items-center text-slate-300"
              aria-label={label + ' entfernen'}
              onClick={() => setConfirm(key)}
            >
              <Trash2 size={16} />
            </button>
          )}
        </div>
        {place &&
          (confirm === key ? (
            <div className="flex gap-2 text-sm">
              <button
                type="button"
                className="flex-1 rounded-xl bg-rose-500/15 p-2 text-rose-300"
                onClick={() => {
                  if (isRecent) changeRecent(recent.filter((r) => r.id !== place.id));
                  else removeFavorite(place.id);
                  setConfirm('');
                }}
              >
                {t('Entfernen', 'Remove')}
              </button>
              <button type="button" className="flex-1 p-2" onClick={() => setConfirm('')}>
                {t('Abbrechen', 'Cancel')}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-1 text-sm">
              <button
                type="button"
                onClick={() => direct(place)}
                className="rounded-xl bg-brand-fill p-2 font-semibold text-on-brand-fill"
              >
                {t('Planen', 'Route')}
              </button>
              <button
                type="button"
                onClick={() => select(place, 'origin')}
                className="rounded-xl bg-slate-800 p-2"
              >
                {t('Als Start', 'Set start')}
              </button>
              <button
                type="button"
                onClick={() => select(place, 'destination')}
                className="rounded-xl bg-slate-800 p-2"
              >
                {t('Als Ziel', 'Set dest.')}
              </button>
            </div>
          ))}
      </article>
    );
  }
  const favs = favorites.filter(matches);
  const recents = recent.filter(matches);
  return (
    <>
      <div className="flex items-center justify-between">
        <button
          type="button"
          className="grid size-10 place-items-center rounded-full bg-card"
          aria-label="Zurück"
          onClick={back}
        >
          <ArrowLeft size={18} />
        </button>
        <h2 className="font-bold">{t('Orte & Favoriten', 'Places & Favorites')}</h2>
        <button
          type="button"
          className="grid size-10 place-items-center rounded-full bg-card"
          aria-label={t('Neuer Favorit', 'New favorite')}
          onClick={() => edit('favorite', null)}
        >
          <Plus size={18} />
        </button>
      </div>
      <input
        type="search"
        className="w-full rounded-xl bg-card p-3"
        aria-label={t('Gespeicherte Orte durchsuchen', 'Search saved places')}
        placeholder={t('Name oder Adresse suchen', 'Search name or address')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {(!query ||
        'zuhause'.includes(query.toLowerCase()) ||
        'home'.includes(query.toLowerCase()) ||
        (home && matches(home))) &&
        row('home', home)}
      {(!query ||
        'arbeit'.includes(query.toLowerCase()) ||
        'work'.includes(query.toLowerCase()) ||
        (work && matches(work))) &&
        row('work', work)}
      <h3 className="text-sm font-bold">
        {t('Favoriten', 'Favorites')} ({favs.length})
      </h3>
      {favs.map((p) => row('favorite', p))}
      {!favs.length && (
        <button
          type="button"
          onClick={() => edit('favorite', null)}
          className="p-2 text-sm text-emerald-300"
        >
          {t('Favorit anlegen', 'Add favorite')}
        </button>
      )}
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold">
          {t('Letzte Ziele', 'Recent destinations')} ({recents.length})
        </h3>
        {!!recent.length && !query && (
          <button
            type="button"
            className="p-2 text-sm text-rose-300"
            onClick={() => setConfirm('all')}
          >
            {t('Verlauf leeren', 'Clear history')}
          </button>
        )}
      </div>
      {confirm === 'all' && (
        <div className="flex gap-4 text-sm">
          <button
            type="button"
            className="p-2 text-rose-300"
            onClick={() => {
              changeRecent([]);
              setConfirm('');
            }}
          >
            {t('Alle Ziele entfernen', 'Remove all recent')}
          </button>
          <button type="button" className="p-2" onClick={() => setConfirm('')}>
            {t('Abbrechen', 'Cancel')}
          </button>
        </div>
      )}
      {recents.map((p) => row('recent', p))}
      {!recents.length && (
        <p className="text-sm text-slate-400">
          {query
            ? t('Keine passenden letzten Ziele.', 'No matching recent destinations.')
            : t(
                'Hier erscheinen deine zuletzt geplanten Ziele.',
                'Your recently planned destinations appear here.',
              )}
        </p>
      )}
    </>
  );
}
