package com.ortinga.sbrp.route

import com.ortinga.sbrp.model.AppPreferences
import com.ortinga.sbrp.model.EvRouteSummary
import com.ortinga.sbrp.net.Http
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject

data class LiveTelemetrySnapshot(
    val socPct: Int,
    val isCharging: Boolean = false,
    val chargingPowerKw: Double? = null,
    val batteryTempC: Double? = null,
)

class SbrpApiClient(private val prefs: AppPreferences) {

    private val http = Http.withTimeouts(12, 35)

    private fun Request.Builder.withServerAuth(): Request.Builder {
        if (prefs.cfAccessClientId.isNotBlank() && prefs.cfAccessClientSecret.isNotBlank()) {
            header("CF-Access-Client-Id", prefs.cfAccessClientId)
            header("CF-Access-Client-Secret", prefs.cfAccessClientSecret)
        }
        if (prefs.apiToken.isNotBlank()) {
            header("Authorization", "Bearer ${prefs.apiToken}")
        }
        return this
    }

    private fun validatedBackendUrl(): String? = Http.secureBaseUrl(prefs.backendUrl)

    suspend fun fetchLatestTelemetry(): LiveTelemetrySnapshot? = withContext(Dispatchers.IO) {
        val base = validatedBackendUrl() ?: return@withContext null
        runCatching {
            val req = Request.Builder()
                .url("$base/api/telemetry/latest")
                .withServerAuth()
                .get()
                .build()
            http.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return@use null
                val json = JSONObject(res.body?.string() ?: return@use null)
                val reading = json.optJSONObject("reading") ?: return@use null
                val soc = reading.optInt("socPct", -1).takeIf { it in 0..100 } ?: return@use null
                val charging = reading.optBoolean("isCharging", false)
                val power = if (reading.has("chargingPowerKw") && !reading.isNull("chargingPowerKw")) {
                    reading.optDouble("chargingPowerKw").takeIf { it.isFinite() }
                } else {
                    null
                }
                val temp = if (reading.has("batteryTempC") && !reading.isNull("batteryTempC")) {
                    reading.optDouble("batteryTempC").takeIf { it.isFinite() }
                } else {
                    null
                }
                LiveTelemetrySnapshot(
                    socPct = soc,
                    isCharging = charging,
                    chargingPowerKw = power,
                    batteryTempC = temp,
                )
            }
        }.getOrNull()
    }

    suspend fun fetchLatestLiveSoc(): Int? = fetchLatestTelemetry()?.socPct

    private fun parseActiveRouteJson(r: JSONObject): EvRouteSummary? {
        val origin = r.optString("originLabel").takeIf { it.isNotBlank() } ?: return null
        val dest = r.optString("destinationLabel").takeIf { it.isNotBlank() } ?: return null
        val totalKm = r.optDouble("totalDistanceKm", 0.0)
        if (totalKm <= 0.0) return null

        val profileList = mutableListOf<Pair<Double, Int>>()
        val arr = r.optJSONArray("expectedSocProfile")
        if (arr != null) {
            for (i in 0 until arr.length()) {
                val pt = arr.optJSONObject(i) ?: continue
                val km = pt.optDouble("km", Double.NaN)
                val soc = pt.optInt("socPct", -1)
                if (km.isFinite() && soc in 0..100) {
                    profileList.add(km to soc)
                }
            }
        }

        return EvRouteSummary(
            originLabel = origin,
            destinationLabel = dest,
            totalDistanceKm = totalKm,
            remainingDistanceKm = totalKm,
            etaMinutes = r.optInt("etaMinutes", 60),
            currentSocPct = r.optInt("startSocPct", 80),
            arrivalSocPct = r.optInt("arrivalSocPct", 20),
            nextChargerName = if (r.isNull("nextChargerName")) null else r.optString("nextChargerName").takeIf { it.isNotBlank() },
            nextChargerPowerKw = if (r.isNull("nextChargerPowerKw")) null else r.optInt("nextChargerPowerKw"),
            nextChargerDistanceKm = if (r.isNull("nextChargerDistanceKm")) null else r.optDouble("nextChargerDistanceKm"),
            nextChargerArrivalSocPct = if (r.isNull("nextChargerArrivalSocPct")) null else r.optInt("nextChargerArrivalSocPct"),
            nextChargerDepartureSocPct = if (r.has("nextChargerDepartureSocPct") && !r.isNull("nextChargerDepartureSocPct")) {
                r.optInt("nextChargerDepartureSocPct")
            } else {
                null
            },
            nextChargerChargeMin = if (r.isNull("nextChargerChargeMin")) null else r.optInt("nextChargerChargeMin"),
            nextChargerLat = if (r.has("nextChargerLat") && !r.isNull("nextChargerLat")) r.optDouble("nextChargerLat") else null,
            nextChargerLng = if (r.has("nextChargerLng") && !r.isNull("nextChargerLng")) r.optDouble("nextChargerLng") else null,
            destinationLat = if (r.has("destinationLat") && !r.isNull("destinationLat")) r.optDouble("destinationLat") else null,
            destinationLng = if (r.has("destinationLng") && !r.isNull("destinationLng")) r.optDouble("destinationLng") else null,
            minChargerArrivalSocPct = r.optInt("minChargerArrivalSocPct", 12),
            minDestinationSocPct = r.optInt("minDestinationSocPct", 15),
            expectedSocProfile = profileList,
            currentRoad = r.optString("currentRoad", "Richtung $dest"),
        )
    }

    /**
     * Fetches the active EV route pushed from the web planner ("An mein Auto senden")
     * via Cloudflare KV (`GET /api/active-route`).
     */
    suspend fun fetchActiveRoute(): EvRouteSummary? = withContext(Dispatchers.IO) {
        val base = validatedBackendUrl() ?: return@withContext null
        runCatching {
            val req = Request.Builder()
                .url("$base/api/active-route")
                .withServerAuth()
                .get()
                .build()
            http.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return@use null
                val json = JSONObject(res.body?.string() ?: return@use null)
                val r = json.optJSONObject("route") ?: return@use null
                parseActiveRouteJson(r)
            }
        }.getOrNull()
    }

    /**
     * Triggers dynamic server-side replanning directly from Android Auto using live GPS +
     * WiCAN SoC/battery temperature and the user's synced KV profile (`POST /api/active-route/replan`).
     */
    suspend fun replanActiveRoute(
        lat: Double,
        lng: Double,
        currentSocPct: Int,
        batteryTempC: Double? = null,
        destinationLat: Double? = null,
        destinationLng: Double? = null,
        destinationLabel: String? = null,
    ): EvRouteSummary? = withContext(Dispatchers.IO) {
        val base = validatedBackendUrl() ?: return@withContext null
        runCatching {
            val payload = JSONObject().apply {
                put("lat", lat)
                put("lng", lng)
                put("currentSocPct", currentSocPct.coerceIn(0, 100))
                if (batteryTempC != null && batteryTempC.isFinite()) put("batteryTempC", batteryTempC)
                if (destinationLat != null && destinationLng != null) {
                    put("destinationLat", destinationLat)
                    put("destinationLng", destinationLng)
                }
                if (!destinationLabel.isNullOrBlank()) put("destinationLabel", destinationLabel)
            }
            val req = Request.Builder()
                .url("$base/api/active-route/replan")
                .withServerAuth()
                .post(payload.toString().toRequestBody("application/json".toMediaType()))
                .build()
            http.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return@use null
                val json = JSONObject(res.body?.string() ?: return@use null)
                val r = json.optJSONObject("route") ?: return@use null
                parseActiveRouteJson(r)
            }
        }.getOrNull()
    }

    /**
     * Pushes live OBD2/WiCAN/phone SoC, HV Battery Temp & GPS straight into Cloudflare KV.
     */
    suspend fun pushTelemetry(
        socPct: Int,
        lat: Double?,
        lng: Double?,
        batteryTempC: Double? = null,
        isCharging: Boolean? = null,
    ): Boolean =
        withContext(Dispatchers.IO) {
            val base = validatedBackendUrl() ?: return@withContext false
            runCatching {
                val payload = JSONObject().apply {
                    put("socPct", socPct)
                    if (batteryTempC != null) put("batteryTempC", batteryTempC)
                    if (isCharging != null) put("isCharging", isCharging)
                    if (lat != null && lng != null) {
                        put("lat", lat)
                        put("lng", lng)
                    }
                    put("source", "Zwischenstrom Android Auto")
                }
                val req = Request.Builder()
                    .url("$base/api/telemetry/push")
                    .withServerAuth()
                    .post(payload.toString().toRequestBody("application/json".toMediaType()))
                    .build()
                http.newCall(req).execute().use { it.isSuccessful }
            }.getOrDefault(false)
        }
}
