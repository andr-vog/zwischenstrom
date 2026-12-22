package com.ortinga.sbrp.glucose

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.ortinga.sbrp.model.GlucoseReading
import com.ortinga.sbrp.model.GlucoseTrend
import org.json.JSONObject

/**
 * Receives real-time local CGM broadcasts directly on the phone from:
 * - xDrip+ (com.eveningoutpost.dexdrip.BgEstimate)
 * - AndroidAPS / AAPS (info.nightscout.androidaps.status)
 * - GlucoDataHandler (de.michelinside.glucodatahandler.GLUCODATA)
 *
 * Works 100% offline inside tunnels and dead zones!
 *
 * The receiver must stay exported for these apps to reach it, so every value is untrusted:
 * readings without a source timestamp, with a timestamp in the future or outside the
 * plausible sensor range are dropped (see [BolusCalculator.acceptedTimestamp]).
 */
class GlucoseBroadcastReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        val now = System.currentTimeMillis()

        when (action) {
            "com.eveningoutpost.dexdrip.BgEstimate" -> {
                val bg = intent.getDoubleExtra("com.eveningoutpost.dexdrip.Extras.BgEstimate", Double.NaN)
                val ts = BolusCalculator.acceptedTimestamp(
                    intent.getLongExtra("com.eveningoutpost.dexdrip.Extras.Time", -1L),
                    now,
                )
                if (BolusCalculator.isPlausibleMgDl(bg) && ts != null) {
                    val slopeName = intent.getStringExtra("com.eveningoutpost.dexdrip.Extras.BgSlopeName")
                    val prev = GlucoseRepository.latestGlucose.value
                    val delta = if (prev != null && (ts - prev.timestampMs) in 60_000..900_000) {
                        bg - prev.mgDl
                    } else {
                        0.0
                    }
                    GlucoseRepository.publish(
                        GlucoseReading(
                            mgDl = bg,
                            deltaMgDl = delta,
                            trend = GlucoseTrend.fromDirection(slopeName),
                            timestampMs = ts,
                            iobUnits = prev?.iobUnits,
                            cobGrams = prev?.cobGrams,
                            source = "xDrip+",
                            iobTimestampMs = prev?.iobMeasuredAtMs(),
                        ),
                    )
                }
            }

            "de.michelinside.glucodatahandler.GLUCODATA" -> {
                val extras = intent.extras ?: return
                val bgInt = extras.getInt("glucose", -1)
                val bgFloat = extras.getFloat("glucose_float", -1f)
                val mgDl = when {
                    bgInt > 20 -> bgInt.toDouble()
                    bgFloat > 20f -> bgFloat.toDouble()
                    else -> return
                }
                if (!BolusCalculator.isPlausibleMgDl(mgDl)) return
                val ts = BolusCalculator.acceptedTimestamp(extras.getLong("time", -1L), now) ?: return
                val delta = extras.getFloat("delta", 0f).toDouble()
                val rate = extras.getFloat("rate", 0f)
                val trend = when {
                    rate >= 2.5f -> GlucoseTrend.DOUBLE_UP
                    rate >= 1.5f -> GlucoseTrend.SINGLE_UP
                    rate >= 0.7f -> GlucoseTrend.FORTY_FIVE_UP
                    rate <= -2.5f -> GlucoseTrend.DOUBLE_DOWN
                    rate <= -1.5f -> GlucoseTrend.SINGLE_DOWN
                    rate <= -0.7f -> GlucoseTrend.FORTY_FIVE_DOWN
                    else -> GlucoseTrend.FLAT
                }
                // Keep the last known IOB/COB (e.g. from the AAPS status broadcast) when this
                // broadcast does not carry them; null would later read as "IOB unknown".
                val prev = GlucoseRepository.latestGlucose.value
                val freshIob = extras.getFloat("iob", Float.NaN).toDouble().takeIf { it.isFinite() }
                val iob = freshIob ?: prev?.iobUnits
                val iobTs = if (freshIob != null) ts else prev?.iobMeasuredAtMs()
                val cob = extras.getFloat("cob", Float.NaN).toDouble().takeIf { it.isFinite() }
                    ?: prev?.cobGrams

                GlucoseRepository.publish(
                    GlucoseReading(
                        mgDl = mgDl,
                        deltaMgDl = delta,
                        trend = trend,
                        timestampMs = ts,
                        iobUnits = iob,
                        cobGrams = cob,
                        source = "GlucoDataHandler",
                        iobTimestampMs = iobTs,
                    ),
                )
            }

            "info.nightscout.androidaps.status" -> {
                val statusJson = intent.getStringExtra("status") ?: return
                runCatching {
                    val obj = JSONObject(statusJson)
                    val iob = obj.optDouble("iob", Double.NaN).takeIf { !it.isNaN() }
                    val cob = obj.optDouble("cob", Double.NaN).takeIf { !it.isNaN() }
                    val bg = obj.optDouble("bg", Double.NaN)
                    val prev = GlucoseRepository.latestGlucose.value
                    val ts = BolusCalculator.acceptedTimestamp(
                        obj.optLong("timestamp", -1L).takeIf { obj.has("timestamp") },
                        now,
                    ) ?: return@runCatching
                    if (BolusCalculator.isPlausibleMgDl(bg)) {
                        GlucoseRepository.publish(
                            GlucoseReading(
                                mgDl = bg,
                                deltaMgDl = obj.optDouble("delta", 0.0),
                                trend = GlucoseTrend.fromDirection(obj.optString("direction")),
                                timestampMs = ts,
                                iobUnits = iob,
                                cobGrams = cob,
                                source = "AAPS",
                            ),
                        )
                    } else if (prev != null && (iob != null || cob != null)) {
                        GlucoseRepository.publish(
                            prev.copy(
                                iobUnits = iob ?: prev.iobUnits,
                                cobGrams = cob ?: prev.cobGrams,
                                iobTimestampMs = if (iob != null) ts else prev.iobMeasuredAtMs(),
                            ),
                        )
                    }
                }
            }
        }
    }
}
