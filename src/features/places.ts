import type { SavedPlace } from '../../shared/types';
import { recordProfileDeletion, saveFavorites, saveHomePlace, saveWorkPlace } from '../lib/storage';
import {
  type SelectedPlace,
  type LocalPlaceOption,
  type PlaceEditorMode,
  isSameCoords,
  toSelectedPlace,
  QUICK_ROUTES,
} from '../lib/places';
import { useFields } from '../state/planner';
import type { usePlanning } from './planning';

export function usePlaces({
  plan,
  runPlan,
}: Pick<ReturnType<typeof usePlanning>, 'plan' | 'runPlan'>) {
  const {
    recentPlaces,
    homePlace,
    setHomePlace,
    workPlace,
    setWorkPlace,
    favorites,
    setFavorites,
    setProfileDeletions,
    origin,
    setOrigin,
    setDestination,
    setWaypoints,
    setCardView,
    setPlacesReturnView,
    setPlaceEditor,
    setLockedChargerIds,
    setExcludedChargerIds,
  } = useFields(
    'recentPlaces',
    'homePlace',
    'setHomePlace',
    'workPlace',
    'setWorkPlace',
    'favorites',
    'setFavorites',
    'setProfileDeletions',
    'origin',
    'setOrigin',
    'setDestination',
    'setWaypoints',
    'setCardView',
    'setPlacesReturnView',
    'setPlaceEditor',
    'setLockedChargerIds',
    'setExcludedChargerIds',
  );
  const handleStarPlace = (place: SelectedPlace | null) => {
    if (!place) return;
    const existingFav = favorites.find((f) => isSameCoords(f, place));
    if (existingFav) {
      const next = favorites.filter((f) => f.id !== existingFav.id);
      setFavorites(next);
      saveFavorites(next);
      setProfileDeletions((prev) => recordProfileDeletion(prev, 'favorites', existingFav.id));
    } else {
      setPlaceEditor({
        mode: 'favorite',
        initialPlace: {
          id: '',
          label: place.label.split(',')[0].trim(),
          address: place.label,
          lat: place.lat,
          lng: place.lng,
          tag: 'favorite',
        },
      });
    }
  };

  const isFavorite = (place: SelectedPlace | null): boolean =>
    Boolean(place && favorites.some((f) => isSameCoords(f, place)));

  const handleSavePlace = (saved: SavedPlace) => {
    if (saved.tag === 'home') {
      const prevHome = homePlace;
      setHomePlace(saved);
      saveHomePlace(saved);
      if (
        !plan ||
        !origin ||
        isSameCoords(origin, prevHome) ||
        isSameCoords(origin, QUICK_ROUTES[0].origin)
      ) {
        setOrigin(toSelectedPlace(saved));
      }
    } else if (saved.tag === 'work') {
      setWorkPlace(saved);
      saveWorkPlace(saved);
    } else {
      const stamped: SavedPlace = { ...saved, updatedAt: new Date().toISOString() };
      const existsIdx = favorites.findIndex((f) => f.id === stamped.id);
      const next =
        existsIdx >= 0
          ? favorites.map((f) => (f.id === stamped.id ? stamped : f))
          : [stamped, ...favorites];
      setFavorites(next);
      saveFavorites(next);
    }
  };

  const handleDeletePlace = (mode: PlaceEditorMode, id?: string) => {
    if (mode === 'home') {
      setHomePlace(null);
      saveHomePlace(null);
    } else if (mode === 'work') {
      setWorkPlace(null);
      saveWorkPlace(null);
    } else if (id) {
      const next = favorites.filter((f) => f.id !== id);
      setFavorites(next);
      saveFavorites(next);
      setProfileDeletions((prev) => recordProfileDeletion(prev, 'favorites', id));
    }
  };

  const openPlacesView = (from: 'home' | 'destinations') => {
    setPlacesReturnView(from);
    setCardView('places');
  };

  const applyPlaceAs = (
    place: { label: string; address?: string; lat: number; lng: number },
    role: 'origin' | 'destination',
    goToDestinations = false,
  ) => {
    const selected = toSelectedPlace(place);
    if (role === 'origin') {
      setOrigin(selected);
    } else {
      setDestination(selected);
    }
    setLockedChargerIds([]);
    setExcludedChargerIds([]);
    if (goToDestinations) {
      setCardView('destinations');
    }
  };

  const routeDirectlyTo = (place: {
    label: string;
    address?: string;
    lat: number;
    lng: number;
  }) => {
    const target = toSelectedPlace(place);
    const defaultOrigin = homePlace ? toSelectedPlace(homePlace) : QUICK_ROUTES[0].origin;
    const candidateOrigin = origin && !isSameCoords(origin, target) ? origin : defaultOrigin;

    // If user clicked e.g. "Zuhause" while origin is also Zuhause, let them pick/GPS Start in Destinations view
    if (isSameCoords(candidateOrigin, target)) {
      setOrigin(null);
      setDestination(target);
      setWaypoints([]);
      setLockedChargerIds([]);
      setExcludedChargerIds([]);
      setCardView('destinations');
      return;
    }

    setOrigin(candidateOrigin);
    setDestination(target);
    setWaypoints([]);
    setLockedChargerIds([]);
    setExcludedChargerIds([]);
    runPlan({
      origin: candidateOrigin,
      destination: target,
      waypoints: [],
      locked: [],
      excluded: [],
    });
  };

  const localPlaceOptions: LocalPlaceOption[] = [
    ...(homePlace
      ? [
          {
            id: `local-home-${homePlace.id}`,
            label: 'Zuhause',
            address: homePlace.address || homePlace.label,
            lat: homePlace.lat,
            lng: homePlace.lng,
            kind: 'home' as const,
          },
        ]
      : []),
    ...(workPlace
      ? [
          {
            id: `local-work-${workPlace.id}`,
            label: 'Arbeit',
            address: workPlace.address || workPlace.label,
            lat: workPlace.lat,
            lng: workPlace.lng,
            kind: 'work' as const,
          },
        ]
      : []),
    ...favorites.map((fav) => ({
      id: `local-fav-${fav.id}`,
      label: fav.label,
      address: fav.address,
      lat: fav.lat,
      lng: fav.lng,
      kind: 'favorite' as const,
    })),
    ...recentPlaces
      .filter(
        (rp) =>
          !isSameCoords(rp, homePlace) &&
          !isSameCoords(rp, workPlace) &&
          !favorites.some((f) => isSameCoords(f, rp)),
      )
      .map((rp) => ({
        id: `local-rec-${rp.id}`,
        label: rp.label,
        address: rp.address,
        lat: rp.lat,
        lng: rp.lng,
        kind: 'recent' as const,
      })),
  ];
  return {
    handleStarPlace,
    isFavorite,
    handleSavePlace,
    handleDeletePlace,
    openPlacesView,
    applyPlaceAs,
    routeDirectlyTo,
    localPlaceOptions,
  };
}
