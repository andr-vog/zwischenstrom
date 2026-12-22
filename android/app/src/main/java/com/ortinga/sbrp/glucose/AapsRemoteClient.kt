package com.ortinga.sbrp.glucose

import android.content.Context
import android.content.Intent
import com.ortinga.sbrp.model.AppPreferences
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import com.ortinga.sbrp.net.Http
import com.ortinga.sbrp.net.NightscoutAuth
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalTime

/** Result of loading the active AAPS profile from Nightscout. */
data class ProfileLoadResult(
    val profile: BolusProfile,
    /** True only when ICR, ISF and target were read from Nightscout (not defaults). */
    val loaded: Boolean,
    val message: String? = null,
)

/**
 * Nightscout integration for the Android Auto carb logger & optional Bolus Wizard:
 * 1. Fetches the active AAPS profile (ICR, ISF, target BG) from Nightscout `/api/v1/profile.json`,
 *    using the schedule entry valid for the current time of day.
 * 2. By default (`directInsulinDeliveryEnabled == false`), logs carbs only (`Carb Correction`).
 * 3. Only when explicitly enabled in phone Settings (`directInsulinDeliveryEnabled == true`),
 *    allows sending a bolus + carbs treatment (`Meal Bolus` / `Correction Bolus`) with strict
 *    max-bolus cap and persisted duplicate guard.
 * 4. Opens AAPS on the phone (parked only).
 */
class AapsRemoteClient(private val prefs: AppPreferences) {

    private val http = Http.withTimeouts(10, 12)

    private fun validatedNightscoutUrl(): String? = Http.secureBaseUrl(prefs.nightscoutUrl)

    suspend fun fetchActiveProfile(): ProfileLoadResult = withContext(Dispatchers.IO) {
        val fallback = BolusProfile(lowGuardMgDl = prefs.lowThresholdMgDl)
        val base = validatedNightscoutUrl()
            ?: return@withContext ProfileLoadResult(
                fallback,
                loaded = false,
                message = if (prefs.nightscoutUrl.isBlank()) "Keine Nightscout-URL" else "Nightscout-URL muss https:// verwenden",
            )

        runCatching {
            NightscoutAuth.execute(http, "$base/api/v1/profile.json?count=1", prefs.nightscoutToken) {
                it.get()
            }.use { res ->
                if (!res.isSuccessful) error("Nightscout HTTP ${res.code}")
                val arr = JSONArray(res.body?.string() ?: error("Leere Antwort"))
                if (arr.length() == 0) error("Kein Profil in Nightscout")
                val doc = arr.getJSONObject(0)
                val activeName = doc.optString("defaultProfile")
                val store = doc.optJSONObject("store")?.optJSONObject(activeName)
                    ?: error("Aktives Profil \"$activeName\" nicht gefunden")

                val secondsOfDay = LocalTime.now().toSecondOfDay()
                val icr = scheduleValueAt(store.optJSONArray("carbratio"), secondsOfDay)
                val rawIsf = scheduleValueAt(store.optJSONArray("sens"), secondsOfDay)
                val rawLow = scheduleValueAt(store.optJSONArray("target_low"), secondsOfDay)
                val rawHigh = scheduleValueAt(store.optJSONArray("target_high"), secondsOfDay) ?: rawLow
                if (icr == null || rawIsf == null || rawLow == null || rawHigh == null) {
                    error("Profil unvollständig (ICR/ISF/Ziel)")
                }

                val isMmol = store.optString("units", doc.optString("units", "mg/dl"))
                    .lowercase().startsWith("mmol")
                val toMgDl = { v: Double -> if (isMmol) v * MGDL_PER_MMOL else v }

                ProfileLoadResult(
                    fallback.copy(
                        icrGramsPerUnit = icr,
                        isfMgDlPerUnit = toMgDl(rawIsf),
                        targetBgMgDl = toMgDl((rawLow + rawHigh) / 2.0),
                    ),
                    loaded = true,
                )
            }
        }.getOrElse { ProfileLoadResult(fallback, loaded = false, message = it.message) }
    }

    /**
     * Logs carbs (no insulin) as a `Carb Correction` treatment.
     * A persisted guard rejects an identical second entry within [DUPLICATE_GUARD_MS]
     * (double tap, screen re-open), so carbs are never counted twice by accident.
     */
    suspend fun sendCarbs(
        carbsGrams: Int,
        note: String = "Android Auto KH-Erfassung",
    ): Result<String> = withContext(Dispatchers.IO) {
        if (carbsGrams <= 0) {
            return@withContext Result.failure(IllegalArgumentException("Keine Kohlenhydrate gewählt."))
        }
        val now = System.currentTimeMillis()
        if (now - prefs.lastCarbEntryMs < DUPLICATE_GUARD_MS && prefs.lastCarbEntryGrams == carbsGrams) {
            return@withContext Result.failure(
                IllegalStateException("Gleicher Eintrag ($carbsGrams g) wurde gerade erst gesendet."),
            )
        }
        val base = validatedNightscoutUrl()
            ?: return@withContext Result.failure(
                IllegalStateException(
                    if (prefs.nightscoutUrl.isBlank()) "Keine Nightscout-URL hinterlegt." else "Nightscout-URL muss https:// verwenden.",
                ),
            )

        runCatching {
            val payload = JSONObject().apply {
                put("eventType", "Carb Correction")
                put("carbs", carbsGrams)
                put("notes", note)
                put("enteredBy", "OrtingaDrive")
                put("created_at", java.time.Instant.ofEpochMilli(now).toString())
            }
            val body = payload.toString().toRequestBody("application/json".toMediaType())

            NightscoutAuth.execute(http, "$base/api/v1/treatments", prefs.nightscoutToken) {
                it.post(body)
            }.use { res ->
                if (!res.isSuccessful) error("Nightscout HTTP ${res.code}")
                prefs.lastCarbEntryMs = now
                prefs.lastCarbEntryGrams = carbsGrams
                prefs.lastBolusUnits = 0.0
                "$carbsGrams g KH eingetragen (kein Insulin abgegeben)"
            }
        }
    }

    /**
     * Sends a direct insulin bolus (and optional carbs) to Nightscout/AAPS.
     * Strictly gated by [AppPreferences.directInsulinDeliveryEnabled], [AppPreferences.maxCarBolusUnits],
     * and the persisted duplicate guard so accidental double-taps cannot double-dose.
     */
    suspend fun sendBolusAndCarbs(
        insulinUnits: Double,
        carbsGrams: Int,
        note: String = "Android Auto Bolus-Wizard",
    ): Result<String> = withContext(Dispatchers.IO) {
        if (!prefs.directInsulinDeliveryEnabled) {
            return@withContext Result.failure(
                IllegalStateException("Direkte Insulinabgabe ist in den Einstellungen deaktiviert."),
            )
        }
        if (!insulinUnits.isFinite() || insulinUnits < 0.0) {
            return@withContext Result.failure(IllegalArgumentException("Ungültige Insulinmenge."))
        }
        if (insulinUnits > prefs.maxCarBolusUnits + 1e-6) {
            return@withContext Result.failure(
                IllegalArgumentException(
                    "Bolus überschreitet das Auto-Limit von ${String.format("%.1f", prefs.maxCarBolusUnits)} U.",
                ),
            )
        }
        if (insulinUnits <= 0.0 && carbsGrams <= 0) {
            return@withContext Result.failure(IllegalArgumentException("Weder Insulin noch KH gewählt."))
        }

        val now = System.currentTimeMillis()
        // Any insulin entry blocks further insulin for a while, not only identical amounts:
        // a retry after a timeout or a changed dose must not stack on top of the first one.
        val sinceLastMs = now - prefs.lastBolusAttemptMs
        if (insulinUnits > 0.0 && sinceLastMs in 0 until BOLUS_LOCKOUT_MS) {
            return@withContext Result.failure(
                IllegalStateException(
                    "Letzter Bolus vor ${sinceLastMs / 60_000} Min. Erneuter Bolus erst nach " +
                        "${BOLUS_LOCKOUT_MS / 60_000} Min. oder direkt in AAPS.",
                ),
            )
        }
        val sameBolus = kotlin.math.abs(prefs.lastBolusUnits - insulinUnits) < 0.01
        if (now - prefs.lastCarbEntryMs < DUPLICATE_GUARD_MS &&
            prefs.lastCarbEntryGrams == carbsGrams &&
            sameBolus
        ) {
            return@withContext Result.failure(
                IllegalStateException(
                    "Identischer Eintrag (${String.format("%.2f", insulinUnits)} U / $carbsGrams g) wurde gerade erst gesendet.",
                ),
            )
        }

        val base = validatedNightscoutUrl()
            ?: return@withContext Result.failure(
                IllegalStateException(
                    if (prefs.nightscoutUrl.isBlank()) "Keine Nightscout-URL hinterlegt." else "Nightscout-URL muss https:// verwenden.",
                ),
            )

        runCatching {
            val eventType = when {
                insulinUnits > 0.0 && carbsGrams > 0 -> "Meal Bolus"
                insulinUnits > 0.0 -> "Correction Bolus"
                else -> "Carb Correction"
            }
            val payload = JSONObject().apply {
                put("eventType", eventType)
                if (insulinUnits > 0.0) put("insulin", insulinUnits)
                if (carbsGrams > 0) put("carbs", carbsGrams)
                put("notes", note)
                put("enteredBy", "OrtingaDrive")
                put("created_at", java.time.Instant.ofEpochMilli(now).toString())
            }
            val body = payload.toString().toRequestBody("application/json".toMediaType())

            if (insulinUnits > 0.0) prefs.lastBolusAttemptMs = now
            NightscoutAuth.execute(http, "$base/api/v1/treatments", prefs.nightscoutToken) {
                it.post(body)
            }.use { res ->
                if (!res.isSuccessful) {
                    // A definite rejection means nothing was stored: release the lock.
                    if (insulinUnits > 0.0) prefs.lastBolusAttemptMs = 0L
                    error("Nightscout HTTP ${res.code}")
                }
                prefs.lastCarbEntryMs = now
                prefs.lastCarbEntryGrams = carbsGrams
                prefs.lastBolusUnits = insulinUnits
                if (insulinUnits > 0.0) {
                    // Nightscout stores this as a treatment record; the wording must not
                    // claim that a pump delivered insulin.
                    "In Nightscout eingetragen: ${String.format("%.2f", insulinUnits)} U + $carbsGrams g KH"
                } else {
                    "$carbsGrams g KH eingetragen (kein Insulin)"
                }
            }
        }
    }

    /**
     * Opens AAPS directly on the phone display (only allowed while parked in Android Auto).
     */
    fun openAapsOnPhone(context: Context): Boolean {
        val packages = listOf(
            "info.nightscout.androidaps",
            "info.nightscout.aaps",
        )
        for (pkg in packages) {
            val launch = context.packageManager.getLaunchIntentForPackage(pkg)
            if (launch != null) {
                launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(launch)
                return true
            }
        }
        return false
    }

    companion object {
        const val MGDL_PER_MMOL = 18.0182
        const val DUPLICATE_GUARD_MS = 2 * 60_000L

        /** No second insulin entry from the car within this window. */
        const val BOLUS_LOCKOUT_MS = 15 * 60_000L

        /**
         * Picks the value of a Nightscout profile schedule (`[{time, timeAsSeconds, value}]`)
         * that is valid at [secondsOfDay]: the last entry starting at or before that time.
         */
        fun scheduleValueAt(schedule: JSONArray?, secondsOfDay: Int): Double? {
            if (schedule == null || schedule.length() == 0) return null
            var best: Double? = null
            var bestStart = -1
            for (i in 0 until schedule.length()) {
                val entry = schedule.optJSONObject(i) ?: continue
                val value = entry.optDouble("value", Double.NaN)
                if (!value.isFinite()) continue
                val start = entry.optInt("timeAsSeconds", parseHhMm(entry.optString("time")))
                if (start in (bestStart + 1)..secondsOfDay) {
                    best = value
                    bestStart = start
                }
            }
            return best
        }

        private fun parseHhMm(raw: String): Int {
            val parts = raw.split(":")
            val h = parts.getOrNull(0)?.toIntOrNull() ?: return 0
            val m = parts.getOrNull(1)?.toIntOrNull() ?: 0
            return h * 3600 + m * 60
        }
    }
}
