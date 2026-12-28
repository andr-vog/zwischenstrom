export interface LatLng {
  lat: number;
  lng: number;
}

export interface PlaceSuggestion {
  id: string;
  label: string;
  sublabel?: string;
  lat: number;
  lng: number;
  source: 'tomtom' | 'photon' | 'nominatim';
}

export interface ChargingCurvePoint {
  soc: number; // 0..100
  powerKw: number;
}

/** A planned break at a visited place. The car may charge slowly (AC) in the meantime. */
export interface StayOptions {
  minutes: number;
  /** Power of the socket or wallbox; 0 = the car does not charge. */
  chargePowerKw: number;
  /** Charging ends at this level (%). */
  chargeToSocPct: number;
}

/** A fast charge wanted right at a waypoint. */
export interface FastChargeWish {
  /** Network id; empty = whichever suits best. */
  network: string;
  toSocPct: number;
}

/**
 * A visited place. `stay` counts for waypoints and for the turning point of a round trip,
 * `fastCharge` for waypoints only.
 */
export type VisitedPlace = LatLng & {
  label: string;
  stay?: StayOptions;
  fastCharge?: FastChargeWish;
};

export interface VehicleProfile {
  id: string;
  name: string;
  subtitle: string;
  colorHex: string;
  colorName: string;
  chemistry: 'LFP' | 'NMC';
  batteryUsableKwh: number;
  motorPowerKw: number;
  maxDcPowerKw: number;
  maxAcPowerKw: number;
  curbWeightKg: number;
  cd: number;
  frontalAreaM2: number;
  rollingResistance: number;
  drivetrainEfficiency: number;
  regenEfficiency: number;
  hasHeatPump: boolean;
  hasBatteryPreconditioning: boolean;
  wheelSizeInch: number;
  bikeRackDragIncreasePct: number;
  bikeRackWeightKg: number;
  consumptionAdjustmentPct: number; // user calibration (+/- %)
  /**
   * Learned correction per temperature band (%), applied to each segment by its temperature.
   * Bands without a value use consumptionAdjustmentPct. Set only on planning requests.
   */
  consumptionAdjustmentByBandPct?: Partial<Record<TemperatureBand, number>>;
  /**
   * Factors learned from recorded drives (segmentModel.ts) on air drag, rolling resistance and
   * heating/cooling. When set, they replace the percentage correction. Set only on requests.
   */
  learnedFactors?: LearnedFactors;
  referenceConsumption110Kwh100: number;
  chargingCurve: ChargingCurvePoint[];
}

export type TemperatureBand = 'cold' | 'mild' | 'warm';

export interface LearnedFactors {
  aero: number;
  rolling: number;
  hvac: number;
}

/**
 * One stretch of a recorded drive between two battery readings: the measured energy and what
 * the uncalibrated model expected for it, split by cause. Synced with the profile.
 */
export interface DrivenSegment {
  id: string;
  tripId: string;
  date: string;
  vehicleId: string;
  capacityKwh: number;
  bikeRackMounted: boolean;
  km: number;
  measuredKwh: number;
  aeroKwh: number;
  rollingKwh: number;
  hvacKwh: number;
  /** Elevation, regeneration and everything not scaled by a learned factor. */
  restKwh: number;
  tempC: number;
}

export type NetworkPreference = 'prefer' | 'neutral' | 'avoid';

export interface ChargingNetworkDef {
  id: string;
  name: string;
  region: 'DE' | 'EU';
  color: string;
  defaultPriceEurPerKwh: number;
  keywords: string[];
}

export interface SavedPlace {
  id: string;
  label: string;
  address?: string;
  lat: number;
  lng: number;
  tag?: 'home' | 'work' | 'favorite';
  updatedAt?: string;
}

export interface RecentPlace {
  id: string;
  label: string;
  address?: string;
  lat: number;
  lng: number;
  usedAt: string;
}

export type ChargeStopStrategy = 'optimal' | 'fewer' | 'fewest';
export type RouteOptimizationGoal = 'fastest' | 'cheapest' | 'scenic';
export type WeatherMode = 'realtime' | 'seasonal' | 'manual';

export interface CalibrationEntry {
  vehicleId?: string;
  tripId?: string;
  capacityKwh?: number;
  baseAdjustmentPct?: number;
  measuredKwh?: number;
  errorPct?: number;
  id: string;
  date: string;
  routeLabel: string;
  distanceKm: number;
  predictedArrivalSocPct: number;
  actualArrivalSocPct: number;
  deltaSocPct: number;
  bikeRackMounted: boolean;
  avgTempC: number;
  appliedAdjustmentPct: number;
  /** Correction this trip alone implies: (100 + adjustment used) · measured/planned − 100. */
  impliedAdjustmentPct?: number;
}

export interface StationNote {
  stationId: string;
  name: string;
  rating: 'favorite' | 'avoid' | 'note';
  note: string;
  updatedAt: string;
  /** Position and operator, needed to record the load of a favourite. */
  lat?: number;
  lng?: number;
  networkId?: string | null;
  operator?: string;
}

export interface NearbyAmenities {
  restroom: boolean;
  restaurant: boolean;
  cafe: boolean;
  fastFood: boolean;
  supermarket: boolean;
  shelter: boolean;
  highlights: string[];
}

export interface TollAdvisory {
  id: string;
  country: 'AT' | 'DE' | 'SI' | 'IT' | 'CH' | 'HR';
  label: string;
  detail: string;
  kind: 'vignette' | 'section-toll' | 'toll' | 'igl';
}

export interface SubscriptionAdvice {
  providerName: string;
  monthlyFeeEur: number;
  tripSavingsEur: number;
  netSavingsAfterFeeEur: number;
  summary: string;
}

export interface MealBreakOption {
  enabled: boolean;
  afterHours: number; // e.g. 2.0 hours
  durationMin: number; // e.g. 35 min
}

export interface ActiveCarRoute {
  originLabel: string;
  destinationLabel: string;
  destinationLat?: number;
  destinationLng?: number;
  totalDistanceKm: number;
  etaMinutes: number;
  startSocPct: number;
  arrivalSocPct: number;
  minChargerArrivalSocPct?: number;
  minDestinationSocPct?: number;
  nextChargerName: string | null;
  nextChargerPowerKw: number | null;
  nextChargerDistanceKm: number | null;
  nextChargerArrivalSocPct: number | null;
  nextChargerDepartureSocPct?: number | null;
  nextChargerChargeMin: number | null;
  nextChargerLat?: number | null;
  nextChargerLng?: number | null;
  preconditionAtKm: number | null;
  currentRoad: string;
  expectedSocProfile?: Array<{ km: number; socPct: number }>;
  sentAt: string;
}

export interface ProfileDeletions {
  favorites?: Record<string, string>;
  recentPlaces?: Record<string, string>;
  recentClearedAt?: string;
  savedPlans?: Record<string, string>;
  stationNotes?: Record<string, string>;
  calibrationHistory?: Record<string, string>;
}

export interface SyncedUserProfile {
  vehicles: VehicleProfile[];
  activeVehicleId: string;
  /** Standing preferences only; trip draft fields stay on each device (older profiles may still carry them). */
  options: TripPreferences;
  homePlace: SavedPlace | null;
  workPlace: SavedPlace | null;
  favorites: SavedPlace[];
  recentPlaces: RecentPlace[];
  savedPlans: SavedRoutePlan[];
  calibrationHistory: CalibrationEntry[];
  stationNotes?: StationNote[];
  /** Learning data from recorded drives; append-only, newest first. */
  drivenSegments?: DrivenSegment[];
  deleted?: ProfileDeletions;
  updatedAt: string;
  /** Server-assigned, increases by one with every stored write. */
  revision?: number;
  /** Revision the client last received; lets the server detect edits based on the latest state. */
  baseRevision?: number;
}

export interface RouteAvoidOptions {
  tolls: boolean;
  highways: boolean;
  ferriesAndCarTrains: boolean;
  borders: boolean;
}

export interface ChargerAmenityPrefs {
  restroom: boolean;
  trailerFriendly: boolean;
  dogFriendly: boolean;
  familyFriendly: boolean;
}

export interface ChargingCard {
  id: string;
  name: string;
  enabled: boolean;
  color: string;
  /** Network IDs where the card's "own / partner" tariff applies (empty = applies everywhere) */
  partnerNetworkIds: string[];
  billingMode: 'kwh' | 'minute';
  ownRateEur: number; // €/kWh or €/min in partner networks
  roamingRateEur?: number; // optional €/kWh or €/min in non-partner networks (undefined = not valid outside partner nets)
  sessionFeeEur?: number; // optional flat start fee per session
  idleFeeAfterMin?: number; // optional blockiergebühr grace period in minutes (DC/AC)
  idleFeePerMinEur?: number; // optional €/min after grace period
  notes?: string;
}

export interface AdHocPriceInfo {
  pricePerKwhEur?: number;
  pricePerMinEur?: number;
  sessionFeeEur?: number;
  rawText?: string;
  source: 'e-control';
}

export interface StopPriceQuote {
  cardId: string;
  cardName: string;
  estimatedCostEur: number;
  effectiveEurPerKwh: number;
  billingLabel: string; // e.g. "0,49 €/kWh" or "0,45 €/Min"
  isAdHoc?: boolean;
  idleFeeWarning?: string;
}
export interface SavedRoutePlan {
  id: string;
  name: string;
  origin: LatLng & { label: string };
  destination: VisitedPlace;
  waypoints: VisitedPlace[];
  roundTrip: boolean;
  savedAt: string;
  options?: TripOptions;
  vehicleId?: string;
  locked?: string[];
  excluded?: string[];
}

export interface TripOptions {
  startSocPct: number;
  minChargerArrivalSocPct: number;
  minDestinationSocPct: number;
  maxChargeTargetSocPct: number;
  /**
   * Charge level (%) for stops without a level of their own; 0 or missing = as much as needed.
   * The last stop charges only what the arrival level needs.
   */
  standardChargeTargetSocPct?: number;
  /** Show prices and charging cards; false also keeps prices out of the choice of chargers. */
  showCosts?: boolean;
  /** Charge level (%) chosen by the driver per fixed charger id. Applies to fixed chargers only. */
  chargeTargets?: Record<string, number>;
  chargeStopStrategy: ChargeStopStrategy;
  routeOptimizationGoal?: RouteOptimizationGoal;
  mealBreak?: MealBreakOption;
  liveBatteryTempC?: number;
  avoid: RouteAvoidOptions;
  useLiveTraffic: boolean;
  allowSpeedAdjustment: boolean;
  minChargerStalls: number;
  amenities: ChargerAmenityPrefs;
  weatherMode: WeatherMode;
  maxHighwaySpeedKmh: number;
  speedAdjustmentPct: number; // e.g. 100 = normal
  bikeRackMounted: boolean;
  extraWeightKg: number;
  useLiveWeather: boolean;
  departureTimeIso?: string; // ISO string for forecast and traffic (default = now)
  /** Latest arrival at the destination; the planner works out the departure (replaces it). */
  arrivalTimeIso?: string;
  roundTrip: boolean;
  manualTempC: number;
  manualWindKmh: number;
  manualHeadwindMode: 'headwind' | 'tailwind' | 'calm';
  minChargerPowerKw: number;
  /** Charge on Serways service areas wherever the reserves allow it. */
  serwaysOnly?: boolean;
  networkPreferences: Record<string, NetworkPreference>;
  /** Operators added by the driver; matched as part of the operator or station name. */
  preferredOperators?: string[];
  networkPricesEurPerKwh: Record<string, number>;
  chargingCards: ChargingCard[];
  defaultFallbackPriceEurPerKwh: number;
  preferSingleFastStops: boolean;
  batteryPreconditioning: boolean;
}

/** Fields that belong to one trip rather than to the user's standing preferences. */
export type TripDraftField =
  | 'startSocPct'
  | 'departureTimeIso'
  | 'arrivalTimeIso'
  | 'roundTrip'
  | 'liveBatteryTempC'
  | 'chargeTargets';
export type TripPreferences = Omit<TripOptions, TripDraftField> &
  Partial<Pick<TripOptions, TripDraftField>>;

export interface RoutePlanRequest {
  origin: LatLng & { label?: string };
  destination: LatLng & { label?: string; stay?: StayOptions };
  waypoints?: Array<LatLng & { label?: string; stay?: StayOptions; fastCharge?: FastChargeWish }>;
  vehicle: VehicleProfile;
  options: TripOptions;
  tomtomApiKey?: string;
  econtrolApiKey?: string;
  ocmApiKey?: string;
  includeAlternatives?: boolean;
  lockedChargerIds?: string[];
  excludedChargerIds?: string[];
  favoriteChargerIds?: string[];
}

export interface ChargerAvailability {
  total: number;
  available: number;
  occupied: number;
  outOfService: number;
  unknown: number;
  /** When the operator's data was last updated. */
  updatedAt?: string;
  /** The data is too old to say what is free right now. */
  stale?: boolean;
  source?: 'mobidata-bw' | 'tomtom';
}

/** Typical load of a favourite charger, summed up per weekday and hour. */
export interface ChargerHistory {
  stationId: string;
  name: string;
  lat: number;
  lng: number;
  since: string;
  lastDataAt?: string;
  samples: number;
  /** Key "weekday-hour" in German time (0 = Sunday): samples, sum of load shares, times full. */
  buckets: Record<string, [number, number, number]>;
}

export interface ChargerStation {
  id: string;
  name: string;
  operator: string;
  networkId: string | null;
  /** Name of the Serways service area the charger stands on; only set when filtering by it. */
  serways?: string;
  /** Label of the waypoint this charger was chosen for. */
  atWaypoint?: string;
  lat: number;
  lng: number;
  address?: string;
  maxPowerKw: number;
  connectorTypes: string[];
  stallCount?: number;
  distanceFromRouteKm: number;
  routeKm: number;
  source: 'tomtom' | 'mobidata' | 'overpass' | 'openchargemap';
  availabilityId?: string;
  availability?: ChargerAvailability;
  adHocPrice?: AdHocPriceInfo;
  amenitiesText?: string;
}

/** A charger to switch to when the planned one is full or out of order. */
export type BackupCharger = ChargerStation & {
  /** Distance from the planned stop along the route; negative = before it. */
  offsetKm: number;
  /**
   * Battery level on arrival: for chargers further on, coming from the planned stop without
   * charging there; for chargers before it, coming from the previous charge.
   */
  arrivalSocPct: number;
};

/** A stay with the battery levels the plan expects. */
export interface PlannedStay extends StayOptions {
  label: string;
  lat: number;
  lng: number;
  distanceFromStartKm: number;
  arrivalSocPct: number;
  departureSocPct: number;
  energyAddedKwh: number;
}

export interface PlannedChargingStop {
  station: ChargerStation;
  arrivalSocPct: number;
  departureSocPct: number;
  energyAddedKwh: number;
  chargeTimeMin: number;
  overheadTimeMin: number;
  avgChargePowerKw: number;
  peakChargePowerKw: number;
  distanceFromStartKm: number;
  detourKm: number;
  estimatedCostEur: number;
  priceEurPerKwh: number;
  bestCardQuote?: StopPriceQuote;
  adHocQuote?: StopPriceQuote;
  allQuotes?: StopPriceQuote[];
  nearbyAmenities?: NearbyAmenities;
  preconditioningEnergyKwh?: number;
  preconditioningRecommendedMinBefore?: number;
  coldBatteryWarning?: string;
  isMealBreakStop?: boolean;
  /** Reachable chargers only, the best backup first. */
  alternatives: BackupCharger[];
}

export interface RouteProfilePoint {
  lat: number;
  lng: number;
  distanceKm: number;
  elevationM: number;
  socPct: number;
  speedKmh: number;
  tempC: number;
  headwindKmh: number;
  consumptionKwhPer100: number;
  isChargingStop?: boolean;
  stopName?: string;
}

export interface EnergyBreakdown {
  totalKwh: number;
  aerodynamicKwh: number;
  rollingKwh: number;
  elevationNetKwh: number;
  elevationClimbKwh: number;
  regenRecoveredKwh: number;
  hvacAndAuxKwh: number;
  windImpactKwh: number;
}

export interface WeatherSummary {
  source: 'open-meteo' | 'manual';
  avgTempC: number;
  minTempC: number;
  maxTempC: number;
  avgHeadwindKmh: number; // positive = headwind, negative = tailwind
  maxWindKmh: number;
  precipitationMm: number;
}

export type RouteAlternativeOption = Omit<RoutePlanResponse, 'alternatives'> & {
  id: string;
  label: string;
};

export interface RoutePlanResponse {
  routingProvider: 'google' | 'tomtom' | 'osrm';
  chargerProvider: 'tomtom' | 'mobidata' | 'overpass' | 'ocm' | 'mixed' | 'none';
  origin: LatLng & { label: string };
  destination: VisitedPlace;
  waypoints: VisitedPlace[];
  roundTrip: boolean;
  /** Departure the plan was calculated for; missing in older saved sessions. */
  departureTimeIso?: string;
  reroutedThroughChargers: boolean;
  /** The stops were chosen with the Serways filter. */
  serwaysFilter?: boolean;
  geometry: Array<[number, number]>; // [lng, lat]
  profile: RouteProfilePoint[];
  chargingStops: PlannedChargingStop[];
  stays?: PlannedStay[];
  corridorChargers: ChargerStation[];
  alternatives?: RouteAlternativeOption[];
  /** Set by the app, not the server: the driver picked the shown route (see keepChosenRoute). */
  driverChosen?: boolean;
  tollAdvisories?: TollAdvisory[];
  subscriptionAdvice?: SubscriptionAdvice[];
  summary: {
    totalDistanceKm: number;
    drivingTimeMin: number;
    trafficDelayMin: number;
    chargingTimeMin: number;
    stayTimeMin?: number;
    totalTripTimeMin: number;
    startSocPct: number;
    arrivalSocPct: number;
    avgConsumptionKwh100: number;
    totalEnergyConsumedKwh: number;
    totalEnergyChargedKwh: number;
    estimatedChargingCostEur: number;
    reachableWithoutCharging: boolean;
  };
  energyBreakdown: EnergyBreakdown;
  weather: WeatherSummary;
  warnings: string[];
  computedAt: string;
}

export interface LiveSocConfig {
  provider: 'none' | 'homeassistant' | 'evcc' | 'webhook';
  haUrl: string;
  haToken: string;
  haSocEntity: string;
  haChargingEntity: string;
  haLocationEntity: string;
  evccUrl: string;
  evccVehicleName: string;
  webhookSecret: string;
}

export interface LiveSocReading {
  socPct: number;
  isCharging?: boolean;
  rangeKm?: number;
  batteryTempC?: number;
  chargingPowerKw?: number;
  ambientTempC?: number;
  odometerKm?: number;
  speedKmh?: number;
  lat?: number;
  lng?: number;
  updatedAt: string;
  source: string;
}
