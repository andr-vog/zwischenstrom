package com.ortinga.sbrp.glucose

import com.ortinga.sbrp.model.AppPreferences
import com.ortinga.sbrp.model.GlucoseReading
import com.ortinga.sbrp.model.GlucoseTrend
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withContext
import com.ortinga.sbrp.net.Http
import com.ortinga.sbrp.net.NightscoutAuth
import org.json.JSONArray

object GlucoseRepository {
    private val http = Http.withTimeouts(8, 8)

    private val _latestGlucose = MutableStateFlow<GlucoseReading?>(null)
    val latestGlucose: StateFlow<GlucoseReading?> = _latestGlucose.asStateFlow()

    fun publish(reading: GlucoseReading) {
        _latestGlucose.value = reading
    }

    /**
     * Fallback Nightscout fetch when local AAPS/xDrip broadcast hasn't updated recently.
     */
    suspend fun pollNightscout(prefs: AppPreferences): Result<GlucoseReading> =
        withContext(Dispatchers.IO) {
            if (prefs.nightscoutUrl.isBlank()) {
                return@withContext Result.failure(IllegalStateException("Keine Nightscout-URL konfiguriert"))
            }
            val base = Http.secureBaseUrl(prefs.nightscoutUrl)
                ?: return@withContext Result.failure(IllegalStateException("Nightscout-URL muss https:// verwenden"))
            runCatching {
                NightscoutAuth.execute(
                    http,
                    "$base/api/v1/entries.json?count=2",
                    prefs.nightscoutToken,
                ) { it.get() }.use { res ->
                    if (!res.isSuccessful) error("Nightscout HTTP ${res.code}")
                    val body = res.body?.string() ?: error("Leere Antwort")
                    val arr = JSONArray(body)
                    if (arr.length() == 0) error("Keine Einträge in Nightscout")

                    val latest = arr.getJSONObject(0)
                    val sgv = latest.getDouble("sgv")
                    val now = System.currentTimeMillis()
                    // Same checks as for local broadcasts: no reading without a real, past timestamp.
                    val timestamp = BolusCalculator.acceptedTimestamp(
                        latest.optLong("date", 0L).takeIf { it > 0L },
                        now,
                    ) ?: error("Nightscout-Wert ohne gültigen Zeitstempel")
                    if (!BolusCalculator.isPlausibleMgDl(sgv)) error("Unplausibler Nightscout-Wert")
                    val prevSgv = if (arr.length() > 1) arr.getJSONObject(1).optDouble("sgv", sgv) else sgv
                    val reading = GlucoseReading(
                        mgDl = sgv,
                        deltaMgDl = sgv - prevSgv,
                        trend = GlucoseTrend.fromDirection(latest.optString("direction")),
                        timestampMs = timestamp,
                        iobUnits = _latestGlucose.value?.iobUnits,
                        cobGrams = _latestGlucose.value?.cobGrams,
                        source = "Nightscout",
                        iobTimestampMs = _latestGlucose.value?.iobMeasuredAtMs(),
                    )
                    publish(reading)
                    reading
                }
            }
        }
}
