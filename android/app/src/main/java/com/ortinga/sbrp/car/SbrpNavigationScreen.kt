package com.ortinga.sbrp.car

import android.Manifest
import android.annotation.SuppressLint
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import androidx.car.app.AppManager
import androidx.car.app.CarContext
import androidx.car.app.CarToast
import androidx.car.app.Screen
import androidx.car.app.model.Action
import androidx.car.app.model.ActionStrip
import androidx.car.app.model.Alert
import androidx.car.app.model.CarColor
import androidx.car.app.model.CarText
import androidx.car.app.model.DateTimeWithZone
import androidx.car.app.model.Distance
import androidx.car.app.model.Template
import androidx.car.app.navigation.NavigationManager
import androidx.car.app.navigation.NavigationManagerCallback
import androidx.car.app.navigation.model.Destination
import androidx.car.app.navigation.model.Maneuver
import androidx.car.app.navigation.model.MessageInfo
import androidx.car.app.navigation.model.NavigationTemplate
import androidx.car.app.navigation.model.RoutingInfo
import androidx.car.app.navigation.model.Step
import androidx.car.app.navigation.model.TravelEstimate
import androidx.car.app.navigation.model.Trip
import androidx.car.app.versioning.CarAppApiLevels
import androidx.core.content.ContextCompat
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import com.ortinga.sbrp.glucose.GlucoseRepository
import com.ortinga.sbrp.model.AppPreferences
import com.ortinga.sbrp.model.EvRouteSummary
import com.ortinga.sbrp.model.GlucoseReading
import com.ortinga.sbrp.model.GlucoseTrend
import com.ortinga.sbrp.obd.ObdRepository
import com.ortinga.sbrp.route.CarDynamicPlanner
import com.ortinga.sbrp.route.SbrpApiClient
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.util.TimeZone
import kotlin.math.max

class SbrpNavigationScreen(carContext: CarContext) : Screen(carContext) {

    private val prefs = AppPreferences(carContext)
    private val apiClient = SbrpApiClient(prefs)
    private val renderer = CarHudSurfaceRenderer(carContext, prefs)
    private val navigationManager = carContext.getCarService(NavigationManager::class.java)
    private val locationManager = carContext.getSystemService(LocationManager::class.java)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    private var latestGlucose: GlucoseReading? = GlucoseRepository.latestGlucose.value
    /** The active route from the planner; null until one is started there (no demo data). */
    private var routeSummary: EvRouteSummary? = null
    private var navigationActive = false
    private var lastGlucoseAlertMs = 0L
    private var lastObdTelemetryPushMs = 0L
    private var lastDynamicReplanMs = 0L
    private var replanning = false
    private var lastChargeReadyAlertKey: String? = null

    // Live GPS & local charging detection
    private var locationUpdatesActive = false
    private var lastLat: Double? = null
    private var lastLng: Double? = null
    private var lastSpeedKmh: Double = 0.0
    private var lastObdSocForChargeDetect: Int? = null
    private var locallyDetectedCharging = false

    private val locationListener = object : LocationListener {
        override fun onLocationChanged(location: Location) {
            lastLat = location.latitude
            lastLng = location.longitude
            lastSpeedKmh = if (location.hasSpeed()) (location.speed * 3.6) else 0.0
            if (lastSpeedKmh >= 5.0) {
                locallyDetectedCharging = false
            }
            updateRemainingDistanceFromGps()
        }
    }

    init {
        renderer.attach()

        navigationManager.setNavigationManagerCallback(object : NavigationManagerCallback {
            override fun onStopNavigation() {
                navigationActive = false
                invalidate()
            }

            override fun onAutoDriveEnabled() {
                // Supported for DHU / Play Console validation
            }
        })

        lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onCreate(owner: LifecycleOwner) {
                startObservers()
            }

            override fun onStart(owner: LifecycleOwner) {
                // Also picks up a permission granted on the phone after the car session began.
                startLocationUpdates()
            }

            override fun onDestroy(owner: LifecycleOwner) {
                stopLocationUpdates()
                if (navigationActive) {
                    navigationManager.navigationEnded()
                }
                scope.cancel()
            }
        })
    }

    @SuppressLint("MissingPermission")
    private fun startLocationUpdates() {
        if (locationUpdatesActive) return
        val hasFine = ContextCompat.checkSelfPermission(
            carContext,
            Manifest.permission.ACCESS_FINE_LOCATION,
        ) == PackageManager.PERMISSION_GRANTED
        val hasCoarse = ContextCompat.checkSelfPermission(
            carContext,
            Manifest.permission.ACCESS_COARSE_LOCATION,
        ) == PackageManager.PERMISSION_GRANTED
        if (!hasFine && !hasCoarse) return

        val lm = locationManager ?: return
        runCatching {
            val provider = if (hasFine && lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                LocationManager.GPS_PROVIDER
            } else {
                LocationManager.NETWORK_PROVIDER
            }
            lm.getLastKnownLocation(provider)?.let {
                lastLat = it.latitude
                lastLng = it.longitude
            }
            lm.requestLocationUpdates(provider, 5_000L, 25f, locationListener)
            locationUpdatesActive = true
        }
    }

    private fun stopLocationUpdates() {
        runCatching {
            locationManager?.removeUpdates(locationListener)
        }
        locationUpdatesActive = false
    }

    private fun updateRemainingDistanceFromGps() {
        val route = routeSummary ?: return
        val lat = lastLat ?: return
        val lng = lastLng ?: return
        if (route.destinationLat == null || route.destinationLng == null) return
        val driven = CarDynamicPlanner.estimateDrivenKm(lat, lng, route)
        val remaining = max(0.0, route.totalDistanceKm - driven)
        val nextDist = route.nextChargerDistanceKm?.let { max(0.0, it - driven) }
        routeSummary = route.copy(
            remainingDistanceKm = remaining,
            nextChargerDistanceKm = nextDist ?: route.nextChargerDistanceKm,
        )
        renderer.updateState(latestGlucose, routeSummary)
    }

    private fun showCarAlert(alertId: Int, title: String, subtitle: String) {
        if (carContext.carAppApiLevel < CarAppApiLevels.LEVEL_5) return
        val alert = Alert.Builder(alertId, CarText.create(title), 10_000L)
            .setSubtitle(CarText.create(subtitle))
            .build()
        carContext.getCarService(AppManager::class.java).showAlert(alert)
    }

    private fun maybeNotifyChargeReady(route: EvRouteSummary) {
        val state = CarDynamicPlanner.evaluateChargingState(route) ?: return
        if (!state.readyToContinue) return
        val key = "${state.stationName}:${state.targetSocPct}"
        if (lastChargeReadyAlertKey == key) return
        lastChargeReadyAlertKey = key
        showCarAlert(
            alertId = 1003,
            title = "Genug geladen (${state.currentSocPct}%)",
            subtitle = "Du kannst jetzt Richtung ${route.destinationLabel} weiterfahren!",
        )
    }

    private fun maybeTriggerDynamicReplan(actualSocPct: Int, batteryTempC: Double?) {
        val route = routeSummary ?: return
        val lat = lastLat ?: return
        val lng = lastLng ?: return
        if (replanning) return

        val drivenKm = CarDynamicPlanner.estimateDrivenKm(lat, lng, route)
        val reason = CarDynamicPlanner.shouldAutoReplan(
            nowMs = System.currentTimeMillis(),
            lastReplanMs = lastDynamicReplanMs,
            route = route,
            drivenKm = drivenKm,
            actualSocPct = actualSocPct,
            autoEnabled = prefs.dynamicAutoReplanEnabled,
        ) ?: return

        triggerDynamicReplan(
            lat = lat,
            lng = lng,
            socPct = actualSocPct,
            batteryTempC = batteryTempC,
            reason = reason,
            manual = false,
        )
    }

    private fun triggerDynamicReplan(
        lat: Double,
        lng: Double,
        socPct: Int,
        batteryTempC: Double?,
        reason: String,
        manual: Boolean,
    ) {
        val route = routeSummary ?: return
        if (replanning) return
        replanning = true
        lastDynamicReplanMs = System.currentTimeMillis()
        scope.launch {
            try {
                val updated = apiClient.replanActiveRoute(
                    lat = lat,
                    lng = lng,
                    currentSocPct = socPct,
                    batteryTempC = batteryTempC,
                    destinationLat = route.destinationLat,
                    destinationLng = route.destinationLng,
                    destinationLabel = route.destinationLabel,
                )
                if (updated != null) {
                    routeSummary = updated.copy(
                        currentSocPct = socPct,
                        isCharging = route.isCharging,
                        chargingPowerKw = route.chargingPowerKw,
                    )
                    renderer.updateState(latestGlucose, routeSummary)
                    pushClusterHudUpdate()
                    invalidate()

                    val nextLabel = updated.nextChargerName?.let {
                        "⚡ $it (${updated.nextChargerDistanceKm?.toInt() ?: 0} km)"
                    } ?: "Direkt ans Ziel (${updated.arrivalSocPct}%)"
                    val title = when (reason) {
                        "soc_low" -> "Ladestopp dynamisch angepasst"
                        "soc_surplus" -> "Ladezeit verkürzt"
                        else -> "Route neu berechnet"
                    }
                    showCarAlert(1002, title, nextLabel)
                } else if (manual) {
                    CarToast.makeText(carContext, "Neuplanung fehlgeschlagen", CarToast.LENGTH_SHORT).show()
                }
            } finally {
                replanning = false
            }
        }
    }

    private fun startObservers() {
        scope.launch {
            GlucoseRepository.latestGlucose.collect { reading ->
                latestGlucose = reading
                renderer.updateState(latestGlucose, routeSummary)
                pushClusterHudUpdate()
                invalidate()
            }
        }

        // Observe live BLE OBD2 (WiCAN Pro / OBDLink CX) SoC & HV battery temp
        scope.launch {
            ObdRepository.reading.collect { obd ->
                if (obd == null) return@collect

                // Local charging detection when parked and SoC rises >= 2%
                val prevSoc = lastObdSocForChargeDetect
                if (prevSoc != null && lastSpeedKmh < 3.0 && obd.socPct >= prevSoc + 2) {
                    locallyDetectedCharging = true
                }
                lastObdSocForChargeDetect = obd.socPct

                val updatedRoute = routeSummary?.copy(
                    currentSocPct = obd.socPct,
                    isCharging = locallyDetectedCharging || (routeSummary?.isCharging == true),
                )
                routeSummary = updatedRoute
                if (updatedRoute != null) {
                    maybeNotifyChargeReady(updatedRoute)
                }
                renderer.updateState(latestGlucose, routeSummary)
                pushClusterHudUpdate()
                invalidate()

                val now = System.currentTimeMillis()
                if (now - lastObdTelemetryPushMs >= OBD_PUSH_INTERVAL_MS) {
                    lastObdTelemetryPushMs = now
                    apiClient.pushTelemetry(
                        socPct = obd.socPct,
                        lat = lastLat,
                        lng = lastLng,
                        batteryTempC = obd.batteryTempC,
                        isCharging = if (locallyDetectedCharging) true else null,
                    )
                }

                maybeTriggerDynamicReplan(obd.socPct, obd.batteryTempC)
            }
        }

        // Periodically poll BLE OBD2 when connected (or auto-connect if enabled in settings)
        scope.launch {
            var retryDelayMs = 15_000L
            var nextConnectAttemptMs = 0L
            while (isActive) {
                val now = System.currentTimeMillis()
                if (ObdRepository.connected.value) {
                    ObdRepository.requestPoll()
                    retryDelayMs = 15_000L
                } else if (
                    prefs.obdAutoConnect &&
                    now >= nextConnectAttemptMs &&
                    ObdRepository.hasBluetoothConnectPermission(carContext)
                ) {
                    // A pending autoConnect attempt is kept; failed lookups back off up to 5 min.
                    ObdRepository.connectConfigured(carContext, prefs)
                    nextConnectAttemptMs = now + retryDelayMs
                    retryDelayMs = (retryDelayMs * 2).coerceAtMost(300_000L)
                }
                delay(15_000L)
            }
        }

        // Periodically refresh active route, Nightscout fallback + Live Telemetry from backend KV
        scope.launch {
            while (isActive) {
                val ageMin = latestGlucose?.ageMinutes() ?: 999
                if (ageMin >= 4 && prefs.nightscoutUrl.isNotBlank()) {
                    GlucoseRepository.pollNightscout(prefs)
                }
                val activeRoute = apiClient.fetchActiveRoute()
                val freshObd = ObdRepository.reading.value?.takeIf { it.ageMinutes() <= 5 }
                val remoteTelemetry = apiClient.fetchLatestTelemetry()
                val liveSoc = freshObd?.socPct ?: remoteTelemetry?.socPct
                val liveTemp = freshObd?.batteryTempC ?: remoteTelemetry?.batteryTempC
                val isCharging = locallyDetectedCharging || (remoteTelemetry?.isCharging == true)
                val chargeKw = remoteTelemetry?.chargingPowerKw

                var changed = false
                if (activeRoute != null) {
                    routeSummary = activeRoute.copy(
                        currentSocPct = liveSoc ?: activeRoute.currentSocPct,
                        isCharging = isCharging,
                        chargingPowerKw = chargeKw,
                    )
                    changed = true
                } else if (liveSoc != null && routeSummary != null) {
                    routeSummary = routeSummary?.copy(
                        currentSocPct = liveSoc,
                        isCharging = isCharging,
                        chargingPowerKw = chargeKw,
                    )
                    changed = true
                }
                if (changed) {
                    updateRemainingDistanceFromGps()
                    routeSummary?.let { maybeNotifyChargeReady(it) }
                    renderer.updateState(latestGlucose, routeSummary)
                    pushClusterHudUpdate()
                    invalidate()
                }
                if (liveSoc != null) {
                    maybeTriggerDynamicReplan(liveSoc, liveTemp)
                }
                delay(45_000L)
            }
        }
    }

    /**
     * Experimental VW ID.Cockpit & AR-HUD sync via NavigationManager.updateTrip().
     * Embeds live blood glucose + trend arrow into the vehicle's instrument cluster navigation feed.
     */
    private fun pushClusterHudUpdate() {
        if (!prefs.cockpitHudSyncEnabled) return
        // The cluster shows navigation only for a real route from the planner.
        val routeSummary = routeSummary ?: run {
            if (navigationActive) {
                navigationManager.navigationEnded()
                navigationActive = false
            }
            return
        }
        if (!navigationActive) {
            navigationManager.navigationStarted()
            navigationActive = true
        }

        val reading = latestGlucose
        val bzLabel = if (reading != null) {
            "BZ ${reading.formattedValue(prefs.useMmol)} ${reading.trend.arrow} (${reading.formattedDelta(prefs.useMmol)}) | ${routeSummary.currentRoad}"
        } else {
            routeSummary.currentRoad
        }

        // Maneuver icons are driving directions: the glucose trend stays a text arrow, never a
        // turn arrow that could be mistaken for one.
        val maneuverType = Maneuver.TYPE_STRAIGHT

        val step = Step.Builder(bzLabel)
            .setRoad(bzLabel)
            .setManeuver(Maneuver.Builder(maneuverType).build())
            .build()

        val etaMs = System.currentTimeMillis() + routeSummary.etaMinutes * 60_000L
        val estimate = TravelEstimate.Builder(
            Distance.create(routeSummary.remainingDistanceKm, Distance.UNIT_KILOMETERS),
            DateTimeWithZone.create(etaMs, TimeZone.getDefault()),
        )
            .setRemainingTimeSeconds(routeSummary.etaMinutes * 60L)
            .build()

        val trip = Trip.Builder()
            .addDestination(
                Destination.Builder()
                    .setName(routeSummary.nextChargerName ?: routeSummary.destinationLabel)
                    .build(),
                estimate,
            )
            .addStep(step, estimate)
            .setCurrentRoad(bzLabel)
            .build()

        navigationManager.updateTrip(trip)
    }

    override fun onGetTemplate(): Template {
        renderer.updateState(latestGlucose, routeSummary)

        val reading = latestGlucose
        val currentRoute = routeSummary
        val chargingState = currentRoute?.let { CarDynamicPlanner.evaluateChargingState(it) }

        val routingInfo = currentRoute?.let { route ->
            val turnCue = if (chargingState != null) {
                if (chargingState.readyToContinue) {
                    "✓ Genug geladen (${chargingState.currentSocPct}%) — Weiter Richtung ${route.destinationLabel}"
                } else {
                    "⚡ Lädt ${chargingState.currentSocPct}% → ${chargingState.targetSocPct}% (noch ~${chargingState.remainingMinutes} Min)"
                }
            } else {
                buildString {
                    append(route.currentRoad)
                    route.nextChargerName?.let {
                        append(" • ⚡ $it (${route.nextChargerDistanceKm?.toInt() ?: 0} km)")
                    }
                }
            }
            val step = Step.Builder(turnCue)
                .setRoad(route.currentRoad)
                .setManeuver(Maneuver.Builder(Maneuver.TYPE_STRAIGHT).build())
                .build()
            RoutingInfo.Builder()
                .setCurrentStep(
                    step,
                    Distance.create(route.nextChargerDistanceKm ?: route.remainingDistanceKm, Distance.UNIT_KILOMETERS),
                )
                .build()
        }

        val travelEstimate = currentRoute?.let { route ->
            val etaMs = System.currentTimeMillis() + route.etaMinutes * 60_000L
            TravelEstimate.Builder(
                Distance.create(route.remainingDistanceKm, Distance.UNIT_KILOMETERS),
                DateTimeWithZone.create(etaMs, TimeZone.getDefault()),
            )
                .setRemainingTimeSeconds(route.etaMinutes * 60L)
                .setRemainingTimeColor(CarColor.GREEN)
                .build()
        }

        val actionStrip = ActionStrip.Builder()
            .addAction(
                Action.Builder()
                    .setTitle("Bolus-Wizard")
                    .setOnClickListener {
                        screenManager.push(BolusWizardScreen(carContext))
                    }
                    .build(),
            )
            .addAction(
                Action.Builder()
                    .setTitle(if (prefs.cockpitHudSyncEnabled) "HUD: AN" else "HUD: AUS")
                    .setOnClickListener {
                        prefs.cockpitHudSyncEnabled = !prefs.cockpitHudSyncEnabled
                        if (prefs.cockpitHudSyncEnabled) {
                            pushClusterHudUpdate()
                        } else if (navigationActive) {
                            navigationManager.navigationEnded()
                            navigationActive = false
                        }
                        invalidate()
                    }
                    .build(),
            )
            .addAction(
                Action.Builder()
                    .setTitle(if (replanning) "Plant…" else "Neu planen")
                    .setOnClickListener {
                        val route = routeSummary
                        val lat = lastLat
                        val lng = lastLng
                        if (route == null || lat == null || lng == null) {
                            CarToast.makeText(
                                carContext,
                                if (route == null) "Keine aktive Route" else "Warte auf GPS-Signal",
                                CarToast.LENGTH_SHORT,
                            ).show()
                        } else {
                            val obd = ObdRepository.reading.value?.takeIf { it.ageMinutes() <= 5 }
                            triggerDynamicReplan(
                                lat = lat,
                                lng = lng,
                                socPct = obd?.socPct ?: route.currentSocPct,
                                batteryTempC = obd?.batteryTempC,
                                reason = "manual",
                                manual = true,
                            )
                        }
                    }
                    .build(),
            )
            .addAction(
                Action.Builder()
                    .setTitle("Sync")
                    .setOnClickListener {
                        scope.launch {
                            if (prefs.nightscoutUrl.isNotBlank()) {
                                GlucoseRepository.pollNightscout(prefs)
                            }
                            val activeRoute = apiClient.fetchActiveRoute()
                            val freshObd = ObdRepository.reading.value?.takeIf { it.ageMinutes() <= 5 }
                            val remoteTelemetry = apiClient.fetchLatestTelemetry()
                            val liveSoc = freshObd?.socPct ?: remoteTelemetry?.socPct
                            val isCharging = locallyDetectedCharging || (remoteTelemetry?.isCharging == true)
                            if (activeRoute != null) {
                                routeSummary = activeRoute.copy(
                                    currentSocPct = liveSoc ?: activeRoute.currentSocPct,
                                    isCharging = isCharging,
                                    chargingPowerKw = remoteTelemetry?.chargingPowerKw,
                                )
                            } else if (liveSoc != null) {
                                routeSummary = routeSummary?.copy(
                                    currentSocPct = liveSoc,
                                    isCharging = isCharging,
                                    chargingPowerKw = remoteTelemetry?.chargingPowerKw,
                                )
                            }
                            renderer.updateState(latestGlucose, routeSummary)
                            pushClusterHudUpdate()
                            invalidate()
                        }
                    }
                    .build(),
            )
            .build()

        val builder = NavigationTemplate.Builder()
            .setActionStrip(actionStrip)
            .setBackgroundColor(CarColor.SECONDARY)
        if (routingInfo != null && travelEstimate != null) {
            builder.setNavigationInfo(routingInfo).setDestinationTravelEstimate(travelEstimate)
        } else {
            builder.setNavigationInfo(
                MessageInfo.Builder("Keine aktive Route")
                    .setText("Route in Ortinga Drive starten oder ans Auto senden.")
                    .build(),
            )
        }

        // Show high-priority Android Auto Alert banner when blood sugar drops low!
        if (reading != null) {
            val isHypo = reading.mgDl <= prefs.lowThresholdMgDl
            val isFastDropNearLow = reading.mgDl <= prefs.lowThresholdMgDl + 20 &&
                (reading.trend == GlucoseTrend.SINGLE_DOWN || reading.trend == GlucoseTrend.DOUBLE_DOWN)

            if (isHypo || isFastDropNearLow) {
                val unitStr = if (prefs.useMmol) "mmol/L" else "mg/dL"
                val now = System.currentTimeMillis()
                if (now - lastGlucoseAlertMs >= GLUCOSE_ALERT_REPEAT_MS) {
                    lastGlucoseAlertMs = now
                    showCarAlert(
                        alertId = 1001,
                        title = "BZ ${reading.formattedValue(prefs.useMmol)} ${reading.trend.arrow} $unitStr",
                        subtitle = if (isHypo) "Achtung: Blutzucker niedrig!" else "Blutzucker fällt schnell!",
                    )
                }
            }
        }

        return builder.build()
    }

    private companion object {
        const val GLUCOSE_ALERT_REPEAT_MS = 5 * 60 * 1000L
        const val OBD_PUSH_INTERVAL_MS = 20_000L
    }
}
