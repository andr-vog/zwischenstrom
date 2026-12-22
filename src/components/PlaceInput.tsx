import { Briefcase, Clock, Home, Loader2, LocateFixed, MapPin, Star, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { PlaceSuggestion } from '../../shared/types';

import { cleanPlaceLabel, type SelectedPlace, type LocalPlaceOption } from '../lib/places';
import { apiFetch, LOGIN_PATH, readJson, SESSION_EXPIRED_MESSAGE } from '../lib/apiClient';
import { getLanguage, useI18n } from '../lib/i18n';
export type { SelectedPlace, LocalPlaceOption } from '../lib/places';
interface PlaceInputProps {
  placeholder: string;
  dotColor?: string;
  hideDot?: boolean;
  value: SelectedPlace | null;
  onChange: (place: SelectedPlace | null) => void;
  tomtomApiKey?: string;
  allowGps?: boolean;
  localPlaces?: LocalPlaceOption[];
  autoFocus?: boolean;
}

export function PlaceInput({
  placeholder,
  dotColor = '#10b981',
  hideDot = false,
  value,
  onChange,
  tomtomApiKey,
  allowGps = false,
  localPlaces = [],
  autoFocus = false,
}: PlaceInputProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState(value?.label ?? '');
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  /** Keyboard-highlighted option: local places first, then address suggestions. */
  const [activeIndex, setActiveIndex] = useState(-1);
  const listId = useId();
  const [gpsLoading, setGpsLoading] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const skipSearchRef = useRef(false);
  const prevValueRef = useRef<SelectedPlace | null>(value);
  // Read the latest typed text inside the value-sync effect without re-running it per keystroke.
  const queryRef = useRef(query);
  queryRef.current = query;
  const selectedLabelRef = useRef(value?.label);
  selectedLabelRef.current = value?.label;

  useEffect(() => {
    if (autoFocus && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [autoFocus]);

  useEffect(() => {
    if (value?.label && value.label !== queryRef.current) {
      skipSearchRef.current = true;
      setQuery(value.label);
    } else if (!value && prevValueRef.current && queryRef.current === prevValueRef.current.label) {
      skipSearchRef.current = true;
      setQuery('');
    }
    prevValueRef.current = value;
    // Keyed on the place itself, not the object identity: parents may pass a fresh object on
    // every render, which would otherwise reset the text while the user is typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value?.label, value?.lat, value?.lng]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    setLoading(false);
    setSearchError(null);
    if (skipSearchRef.current) {
      skipSearchRef.current = false;
      return;
    }
    // Already a chosen place (e.g. on mount): nothing to look up.
    if (query === selectedLabelRef.current) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const headers: Record<string, string> = {};
        if (tomtomApiKey) headers['x-tomtom-key'] = tomtomApiKey;
        const res = await apiFetch(`/api/geocode?q=${encodeURIComponent(trimmed)}`, {
          headers,
          signal: controller.signal,
        });
        const data = await readJson<{ results: PlaceSuggestion[] }>(res);
        if (controller.signal.aborted) return;
        setSearchError(null);
        setSuggestions(data.results ?? []);
        // Late results must not pop open the list of a field the user has already left.
        if (document.activeElement === inputRef.current) setOpen(true);
      } catch (e) {
        if (!controller.signal.aborted) {
          setSuggestions([]);
          setSearchError(
            e instanceof Error
              ? e.message
              : getLanguage() === 'en'
                ? 'Search unavailable.'
                : 'Ortssuche nicht verfügbar.',
          );
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 280);

    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [query, tomtomApiKey]);

  const normalizedQuery = query.trim().toLowerCase();
  const isShowingSelectedValue = Boolean(value && query === value.label);
  const matchingLocalPlaces = localPlaces
    .filter((lp) => {
      if (!normalizedQuery || isShowingSelectedValue) return true;
      return (
        lp.label.toLowerCase().includes(normalizedQuery) ||
        (lp.address?.toLowerCase().includes(normalizedQuery) ?? false)
      );
    })
    .slice(0, 6);

  const handleSelectLocal = (lp: LocalPlaceOption) => {
    skipSearchRef.current = true;
    const displayLabel = cleanPlaceLabel(lp.label, lp.address);
    setQuery(displayLabel);
    setOpen(false);
    setSuggestions([]);
    onChange({ label: displayLabel, lat: lp.lat, lng: lp.lng });
  };

  const handleSelect = (item: PlaceSuggestion) => {
    skipSearchRef.current = true;
    const label = item.sublabel ? `${item.label}, ${item.sublabel.split(',')[0]}` : item.label;
    setQuery(label);
    setOpen(false);
    setSuggestions([]);
    onChange({ label, lat: item.lat, lng: item.lng });
  };

  const optionCount = matchingLocalPlaces.length + suggestions.length;
  const listOpen = open && optionCount > 0;
  const optionId = (i: number) => `${listId}-opt-${i}`;
  const selectOption = (i: number) => {
    if (i < matchingLocalPlaces.length) handleSelectLocal(matchingLocalPlaces[i]);
    else handleSelect(suggestions[i - matchingLocalPlaces.length]);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      setOpen(false);
      setActiveIndex(-1);
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (optionCount === 0) return;
      e.preventDefault();
      if (!open) setOpen(true);
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActiveIndex((i) => (i + step + optionCount) % optionCount);
      return;
    }
    if (e.key === 'Enter' && listOpen && activeIndex >= 0 && activeIndex < optionCount) {
      e.preventDefault();
      selectOption(activeIndex);
      setActiveIndex(-1);
      return;
    }
    if (e.key === 'Enter' && open) {
      if (matchingLocalPlaces.length > 0 && (!isShowingSelectedValue || suggestions.length === 0)) {
        e.preventDefault();
        handleSelectLocal(matchingLocalPlaces[0]);
      } else if (suggestions.length > 0) {
        e.preventDefault();
        handleSelect(suggestions[0]);
      }
    }
  };

  const handleGps = () => {
    if (!navigator.geolocation) return;
    setGpsLoading(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsLoading(false);
        skipSearchRef.current = true;
        const myLoc = t('Mein Standort', 'My location');
        setQuery(myLoc);
        onChange({
          label: myLoc,
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        });
      },
      () => setGpsLoading(false),
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  return (
    <div
      ref={containerRef}
      className="relative"
      onBlur={(e) => {
        // Focus moved elsewhere (Tab, another field, programmatic focus): close this list so only
        // one suggestion list is ever open. Options keep focus via onMouseDown preventDefault.
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <div className="flex h-11 items-center gap-2 rounded-xl bg-transparent px-2 focus-within:bg-white/5 transition">
        {!hideDot && (
          <span
            className="h-2.5 w-2.5 shrink-0 rounded-full ring-4 ring-white/5"
            style={{ backgroundColor: dotColor }}
          />
        )}
        <input
          ref={inputRef}
          type="text"
          value={query}
          placeholder={placeholder}
          aria-label={placeholder}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={listOpen}
          aria-controls={listOpen ? listId : undefined}
          aria-activedescendant={listOpen && activeIndex >= 0 ? optionId(activeIndex) : undefined}
          onFocus={(e) => {
            if (value && query === value.label) {
              e.currentTarget.select();
            }
            if (suggestions.length > 0 || localPlaces.length > 0) {
              setOpen(true);
            }
          }}
          onKeyDown={handleKeyDown}
          onChange={(e) => {
            setActiveIndex(-1);
            setQuery(e.target.value);
            if (value) onChange(null);
            if (localPlaces.length > 0) setOpen(true);
          }}
          className="w-full bg-transparent text-sm font-medium text-slate-100 placeholder-slate-400 outline-none"
        />
        {loading && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-slate-400" />}
        {query && !loading && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setSuggestions([]);
              onChange(null);
              inputRef.current?.focus();
              if (localPlaces.length > 0) setOpen(true);
            }}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-100 transition"
            title={t('Eingabe leeren', 'Clear input')}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
        {allowGps && (
          <button
            type="button"
            onClick={handleGps}
            disabled={gpsLoading}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-emerald-400 transition"
            title={t('Aktuellen GPS-Standort verwenden', 'Use current GPS location')}
          >
            {gpsLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <LocateFixed className="h-4 w-4" />
            )}
          </button>
        )}
      </div>

      {searchError && query.trim().length > 0 && !loading && (
        <p role="alert" className="mt-1 px-1 text-[11px] text-red-400">
          {t('Ortssuche fehlgeschlagen:', 'Search failed:')} {searchError}
          {searchError === SESSION_EXPIRED_MESSAGE && (
            <a href={LOGIN_PATH} className="ml-1 font-bold underline">
              {t('Neu anmelden', 'Sign in again')}
            </a>
          )}
        </p>
      )}

      {listOpen && (
        <ul
          id={listId}
          role="listbox"
          aria-label={t('Vorschläge', 'Suggestions')}
          onMouseDown={(e) => e.preventDefault()}
          className="absolute z-50 mt-1.5 max-h-72 w-full overflow-y-auto rounded-2xl border border-white/10 bg-field/98 p-1.5 shadow-2xl backdrop-blur-xl"
        >
          {matchingLocalPlaces.length > 0 && (
            <>
              <li
                role="presentation"
                className="px-2.5 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400"
              >
                {t('Deine Orte & Favoriten', 'Your places & favorites')}
              </li>
              {matchingLocalPlaces.map((lp, i) => (
                <li
                  key={lp.id}
                  id={optionId(i)}
                  role="option"
                  aria-selected={activeIndex === i}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleSelectLocal(lp)}
                  className={`flex w-full min-h-[44px] items-center gap-2.5 rounded-xl px-2.5 py-2 text-left hover:bg-card transition cursor-pointer ${activeIndex === i ? 'bg-card' : ''}`}
                >
                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                      lp.kind === 'home'
                        ? 'bg-brand-fill/15 text-brand'
                        : lp.kind === 'work'
                          ? 'bg-sky-400/15 text-sky-400'
                          : lp.kind === 'favorite'
                            ? 'bg-amber-400/15 text-amber-400'
                            : 'bg-white/8 text-slate-400'
                    }`}
                  >
                    {lp.kind === 'home' ? (
                      <Home className="h-3.5 w-3.5" />
                    ) : lp.kind === 'work' ? (
                      <Briefcase className="h-3.5 w-3.5" />
                    ) : lp.kind === 'favorite' ? (
                      <Star className="h-3.5 w-3.5 fill-current" />
                    ) : (
                      <Clock className="h-3.5 w-3.5" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-semibold text-white">{lp.label}</span>
                      <span className="shrink-0 rounded-full bg-white/8 px-1.5 py-0.5 text-[9px] font-semibold text-slate-300">
                        {lp.kind === 'home'
                          ? t('Zuhause', 'Home')
                          : lp.kind === 'work'
                            ? t('Arbeit', 'Work')
                            : lp.kind === 'favorite'
                              ? t('Favorit', 'Favorite')
                              : t('Zuletzt', 'Recent')}
                      </span>
                    </div>
                    {lp.address && lp.address !== lp.label && (
                      <div className="truncate text-xs text-slate-400">{lp.address}</div>
                    )}
                  </div>
                </li>
              ))}
            </>
          )}

          {suggestions.length > 0 && (
            <>
              {matchingLocalPlaces.length > 0 && (
                <li
                  role="presentation"
                  className="mt-1 border-t border-white/8 px-2.5 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400"
                >
                  {t('Adresssuche', 'Address search')}
                </li>
              )}
              {suggestions.map((s, j) => {
                const i = matchingLocalPlaces.length + j;
                return (
                  <li
                    key={s.id}
                    id={optionId(i)}
                    role="option"
                    aria-selected={activeIndex === i}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleSelect(s)}
                    className={`flex w-full min-h-[44px] items-center gap-2.5 rounded-xl px-2.5 py-2 text-left hover:bg-card transition cursor-pointer ${activeIndex === i ? 'bg-card' : ''}`}
                  >
                    <MapPin className="h-4 w-4 shrink-0 text-brand" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-slate-100">{s.label}</div>
                      {s.sublabel && (
                        <div className="truncate text-xs text-slate-400">{s.sublabel}</div>
                      )}
                    </div>
                  </li>
                );
              })}
            </>
          )}
        </ul>
      )}
    </div>
  );
}
