package com.ortinga.sbrp.model

import android.content.Context
import androidx.core.content.edit

enum class GlucoseTrend(val arrow: String, val label: String) {
    DOUBLE_UP("⇈", "Stark steigend"),
    SINGLE_UP("↑", "Steigend"),
    FORTY_FIVE_UP("↗", "Leicht steigend"),
    FLAT("→", "Stabil"),
    FORTY_FIVE_DOWN("↘", "Leicht fallend"),
    SINGLE_DOWN("↓", "Fallend"),
    DOUBLE_DOWN("⇊", "Stark fallend"),
    UNKNOWN("?", "Unbekannt");

    companion object {
        fun fromDirection(raw: String?): GlucoseTrend = when (raw?.trim()) {
            "DoubleUp" -> DOUBLE_UP
            "SingleUp" -> SINGLE_UP
            "FortyFiveUp" -> FORTY_FIVE_UP
            "Flat" -> FLAT
            "FortyFiveDown" -> FORTY_FIVE_DOWN
            "SingleDown" -> SINGLE_DOWN
            "DoubleDown" -> DOUBLE_DOWN
            else -> UNKNOWN
        }
    }
}

data class GlucoseReading(
    val mgDl: Double,
    val deltaMgDl: Double,
    val trend: GlucoseTrend,
    val timestampMs: Long,
    val iobUnits: Double? = null,
    val cobGrams: Double? = null,
    val source: String = "AAPS",
    /** When [iobUnits] was actually measured; null means "same as [timestampMs]". */
    val iobTimestampMs: Long? = null,
) {
    /** Timestamp of the IOB value, to carry along when IOB is copied into a newer BG reading. */
    fun iobMeasuredAtMs(): Long? = if (iobUnits == null) null else iobTimestampMs ?: timestampMs

    fun formattedValue(useMmol: Boolean): String =
        if (useMmol) String.format("%.1f", mgDl / 18.0182) else mgDl.toInt().toString()

    fun formattedDelta(useMmol: Boolean): String {
        val sign = if (deltaMgDl >= 0) "+" else ""
        return if (useMmol) "$sign${String.format("%.1f", deltaMgDl / 18.0182)}"
        else "$sign${deltaMgDl.toInt()}"
    }

    fun ageMinutes(nowMs: Long = System.currentTimeMillis()): Int =
        ((nowMs - timestampMs).coerceAtLeast(0L) / 60_000L).toInt()
}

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
    val minDestinationSocPct: Int = 15,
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

    var nightscoutUrl: String
        get() = prefs.getString("nightscout_url", "") ?: ""
        set(value) = prefs.edit { putString("nightscout_url", value.trim().trimEnd('/')) }

    var nightscoutToken: String
        get() = prefs.getString("nightscout_token", "") ?: ""
        set(value) = prefs.edit { putString("nightscout_token", value.trim()) }

    var useMmol: Boolean
        get() = prefs.getBoolean("use_mmol", false)
        set(value) = prefs.edit { putBoolean("use_mmol", value) }

    var lowThresholdMgDl: Int
        get() = prefs.getInt("low_threshold_mgdl", 75)
        set(value) = prefs.edit { putInt("low_threshold_mgdl", value.coerceIn(55, 110)) }

    var highThresholdMgDl: Int
        get() = prefs.getInt("high_threshold_mgdl", 180)
        set(value) = prefs.edit { putInt("high_threshold_mgdl", value.coerceIn(140, 300)) }

    /** Last carb entry sent to Nightscout, persisted so the duplicate guard survives screen/app restarts. */
    var lastCarbEntryMs: Long
        get() = prefs.getLong("last_carb_entry_ms", 0L)
        set(value) = prefs.edit { putLong("last_carb_entry_ms", value) }

    var lastCarbEntryGrams: Int
        get() = prefs.getInt("last_carb_entry_grams", 0)
        set(value) = prefs.edit { putInt("last_carb_entry_grams", value) }

    /**
     * When the last insulin entry was attempted. Set *before* the request so that a timeout
     * with unknown outcome still blocks an immediate retry.
     */
    var lastBolusAttemptMs: Long
        get() = prefs.getLong("last_bolus_attempt_ms", 0L)
        set(value) = prefs.edit { putLong("last_bolus_attempt_ms", value) }

    var lastBolusUnits: Double
        get() = prefs.getFloat("last_bolus_units", 0f).toDouble()
        set(value) = prefs.edit { putFloat("last_bolus_units", value.toFloat()) }

    /**
     * Opt-in safety switch: direct insulin delivery from Android Auto is OFF by default.
     * Only when explicitly enabled in phone settings may BolusWizardScreen send insulin units.
     */
    var directInsulinDeliveryEnabled: Boolean
        get() = prefs.getBoolean("direct_insulin_delivery_enabled", false)
        set(value) = prefs.edit { putBoolean("direct_insulin_delivery_enabled", value) }

    /** Hard cap for direct insulin boluses triggered from Android Auto (default 6.0 U). */
    var maxCarBolusUnits: Double
        get() = prefs.getFloat("max_car_bolus_units", 6.0f).toDouble().coerceIn(0.5, 15.0)
        set(value) = prefs.edit { putFloat("max_car_bolus_units", value.coerceIn(0.5, 15.0).toFloat()) }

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
