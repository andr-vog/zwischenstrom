package com.ortinga.sbrp.route

import com.ortinga.sbrp.model.EvRouteSummary
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

data class CarChargingState(
    val stationName: String,
    val currentSocPct: Int,
    val targetSocPct: Int,
    val livePowerKw: Double?,
    val remainingMinutes: Int,
    val readyToContinue: Boolean,
)

/**
 * Pure Kotlin decision & charging-countdown engine for Android Auto (`SbrpNavigationScreen`).
 * Keeps all dynamic thresholds, cooldowns, and LFP charge-time math testable without Android mocks.
 */
object CarDynamicPlanner {

    const val SOC_LOW_COOLDOWN_MS = 4 * 60_000L
    const val SOC_SURPLUS_COOLDOWN_MS = 5 * 60_000L
    private const val EARTH_RADIUS_KM = 6371.0

    fun haversineKm(lat1: Double, lng1: Double, lat2: Double, lng2: Double): Double {
        val dLat = Math.toRadians(lat2 - lat1)
        val dLng = Math.toRadians(lng2 - lng1)
        val a = sin(dLat / 2) * sin(dLat / 2) +
            cos(Math.toRadians(lat1)) * cos(Math.toRadians(lat2)) *
            sin(dLng / 2) * sin(dLng / 2)
        return 2 * EARTH_RADIUS_KM * atan2(sqrt(a), sqrt(1 - a))
    }

    /**
     * Estimates driven distance (km) along [route] from the vehicle's current GPS position
     * using straight-line distance to destination scaled by a typical 1.18 road factor.
     */
    fun estimateDrivenKm(currentLat: Double, currentLng: Double, route: EvRouteSummary): Double {
        val dLat = route.destinationLat ?: return 0.0
        val dLng = route.destinationLng ?: return 0.0
        val estRemaining = (haversineKm(currentLat, currentLng, dLat, dLng) * 1.18)
            .coerceIn(0.0, route.totalDistanceKm)
        return (route.totalDistanceKm - estRemaining).coerceIn(0.0, route.totalDistanceKm)
    }

    /**
     * Linearly interpolates expected SoC (%) at [drivenKm] from the compact checkpoint table.
     */
    fun interpolateExpectedSoc(profile: List<Pair<Double, Int>>, drivenKm: Double): Int? {
        if (profile.isEmpty()) return null
        if (drivenKm <= profile.first().first) return profile.first().second
        if (drivenKm >= profile.last().first) return profile.last().second
        for (i in 0 until profile.size - 1) {
            val (kmA, socA) = profile[i]
            val (kmB, socB) = profile[i + 1]
            if (drivenKm >= kmA && drivenKm <= kmB && kmB > kmA) {
                val t = (drivenKm - kmA) / (kmB - kmA)
                return (socA + t * (socB - socA)).roundToInt()
            }
        }
        return profile.last().second
    }

    /**
     * Decides whether Android Auto should automatically trigger `POST /api/active-route/replan`.
     * Returns `"soc_low"`, `"soc_surplus"`, or `null` (no replan needed / in cooldown).
     */
    fun shouldAutoReplan(
        nowMs: Long,
        lastReplanMs: Long,
        route: EvRouteSummary,
        drivenKm: Double,
        actualSocPct: Int,
        autoEnabled: Boolean,
    ): String? {
        if (!autoEnabled || route.isCharging) return null
        if (route.destinationLat == null || route.destinationLng == null) return null
        val remainingKm = max(0.0, route.totalDistanceKm - drivenKm)
        if (remainingKm < 3.0) return null

        val expectedSoc = interpolateExpectedSoc(route.expectedSocProfile, drivenKm) ?: return null
        val delta = actualSocPct - expectedSoc
        val sinceLast = if (lastReplanMs > 0L) nowMs - lastReplanMs else Long.MAX_VALUE

        val projectedNextStop = route.nextChargerArrivalSocPct?.let { it + delta }
        val reserveBreached = projectedNextStop != null && projectedNextStop < route.minChargerArrivalSocPct - 2

        if ((delta <= -5 || reserveBreached) && sinceLast >= SOC_LOW_COOLDOWN_MS) {
            return "soc_low"
        }

        if (delta >= 7 && route.nextChargerName != null && remainingKm >= 25.0 && sinceLast >= SOC_SURPLUS_COOLDOWN_MS) {
            return "soc_surplus"
        }

        return null
    }

    /**
     * Computes live charging progress and estimated remaining minutes at the active fast charger
     * (accounting for realistic LFP taper above 70% SoC on VW ID.3 50 kWh).
     */
    fun evaluateChargingState(
        route: EvRouteSummary,
        batteryUsableKwh: Double = 50.0,
    ): CarChargingState? {
        if (!route.isCharging) return null
        val currentSoc = route.currentSocPct.coerceIn(0, 100)
        val targetSoc = (route.nextChargerDepartureSocPct ?: (route.minDestinationSocPct + 20).coerceAtMost(85))
            .coerceIn(10, 100)
        val ready = currentSoc >= targetSoc
        val liveKw = route.chargingPowerKw?.takeIf { it.isFinite() && it > 1.0 }

        val remainingMin = if (ready) {
            0
        } else {
            val lowSpan = max(0, min(targetSoc, 70) - currentSoc)
            val highSpan = max(0, targetSoc - max(currentSoc, 70))
            val lowKw = liveKw?.coerceAtMost(125.0) ?: 78.0
            val highKw = liveKw?.coerceAtMost(50.0) ?: 42.0
            val hours = ((lowSpan / 100.0) * batteryUsableKwh) / lowKw +
                ((highSpan / 100.0) * batteryUsableKwh) / highKw
            max(1, (hours * 60.0).roundToInt())
        }

        return CarChargingState(
            stationName = route.nextChargerName ?: "Aktiver Ladestopp",
            currentSocPct = currentSoc,
            targetSocPct = targetSoc,
            livePowerKw = liveKw,
            remainingMinutes = remainingMin,
            readyToContinue = ready,
        )
    }
}
