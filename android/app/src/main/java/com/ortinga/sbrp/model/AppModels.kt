package com.ortinga.sbrp.model

import android.content.Context
import androidx.core.content.edit

data class EvRouteSummary(
    val originLabel: String,
    val destinationLabel: String,
    val totalDistanceKm: Double,
    val remainingDistanceKm: Double,
    val etaMinutes: Int,
    val currentSocPct: Int,
    val arrivalSocPct: Int,
    val nextChargerName: String?,
    val nextChargerPowerKw: Int?,
    val nextChargerDistanceKm: Double?,
    val nextChargerArrivalSocPct: Int?,
    val nextChargerChargeMin: Int?,
    val currentRoad: String,
    val destinationLat: Double? = null,
    val destinationLng: Double? = null,
    val nextChargerDepartureSocPct: Int? = null,
    val nextChargerLat: Double? = null,
    val nextChargerLng: Double? = null,
    val minChargerArrivalSocPct: Int = 12,
    val minDestinationSocPct: Int = 20,
    val expectedSocProfile: List<Pair<Double, Int>> = emptyList(),
    val isCharging: Boolean = false,
    val chargingPowerKw: Double? = null,
)

class AppPreferences(context: Context) {
    private val prefs = context.getSharedPreferences("sbrp_auto_prefs", Context.MODE_PRIVATE)

    var backendUrl: String
        get() = prefs.getString("backend_url", "") ?: ""
        set(value) = prefs.edit { putString("backend_url", value.trim().trimEnd('/')) }

    var cfAccessClientId: String
        get() = prefs.getString("cf_client_id", "") ?: ""
        set(value) = prefs.edit { putString("cf_client_id", value.trim()) }

    var cfAccessClientSecret: String
        get() = prefs.getString("cf_client_secret", "") ?: ""
        set(value) = prefs.edit { putString("cf_client_secret", value.trim()) }

    /** Optional bearer token matching the server's API_TOKEN. */
    var apiToken: String
        get() = prefs.getString("api_token", "") ?: ""
        set(value) = prefs.edit { putString("api_token", value.trim()) }

    var cockpitHudSyncEnabled: Boolean
        get() = prefs.getBoolean("cockpit_hud_sync", true)
        set(value) = prefs.edit { putBoolean("cockpit_hud_sync", value) }

    /** Paired BLE OBD2 adapter name substring or MAC address (e.g. "WiCAN" or "AA:BB:..."). */
    var obdDeviceQuery: String
        get() = prefs.getString("obd_device_query", "WiCAN") ?: "WiCAN"
        set(value) = prefs.edit { putString("obd_device_query", value.trim()) }

    /** Auto-connect to the paired BLE OBD2 adapter when Android Auto navigation starts. */
    var obdAutoConnect: Boolean
        get() = prefs.getBoolean("obd_auto_connect", false)
        set(value) = prefs.edit { putBoolean("obd_auto_connect", value) }

    /** Automatically replan charging stops in Android Auto when live SoC drifts from plan. */
    var dynamicAutoReplanEnabled: Boolean
        get() = prefs.getBoolean("dynamic_auto_replan", true)
        set(value) = prefs.edit { putBoolean("dynamic_auto_replan", value) }
}
