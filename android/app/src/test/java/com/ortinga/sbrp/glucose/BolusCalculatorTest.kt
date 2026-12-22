package com.ortinga.sbrp.glucose

import com.ortinga.sbrp.model.GlucoseReading
import com.ortinga.sbrp.model.GlucoseTrend
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.File

class BolusCalculatorTest {

    private val now = 1_800_000_000_000L

    private fun reading(
        mgDl: Double = 140.0,
        ageMs: Long = 60_000L,
        iob: Double? = 0.5,
        iobAgeMs: Long? = null,
    ) = GlucoseReading(
        mgDl = mgDl,
        deltaMgDl = 0.0,
        trend = GlucoseTrend.FLAT,
        timestampMs = now - ageMs,
        iobUnits = iob,
        iobTimestampMs = iobAgeMs?.let { now - it },
    )

    @Test
    fun freshCompleteReadingIsAccepted() {
        assertNull(BolusCalculator.suggestionBlockedReason(reading(), profileLoaded = true, nowMs = now))
    }

    @Test
    fun staleOrFutureReadingsAreBlocked() {
        assertNotNull(BolusCalculator.suggestionBlockedReason(reading(ageMs = 16 * 60_000L), true, now))
        assertNotNull(BolusCalculator.suggestionBlockedReason(reading(ageMs = -5 * 60_000L), true, now))
        assertNotNull(BolusCalculator.suggestionBlockedReason(reading(iobAgeMs = -5 * 60_000L), true, now))
        assertNotNull(BolusCalculator.suggestionBlockedReason(reading(iobAgeMs = 20 * 60_000L), true, now))
    }

    @Test
    fun missingInputsAreBlocked() {
        assertNotNull(BolusCalculator.suggestionBlockedReason(null, true, now))
        assertNotNull(BolusCalculator.suggestionBlockedReason(reading(iob = null), true, now))
        assertNotNull(BolusCalculator.suggestionBlockedReason(reading(), profileLoaded = false, nowMs = now))
        assertNotNull(BolusCalculator.suggestionBlockedReason(reading(mgDl = 900.0), true, now))
        assertNotNull(BolusCalculator.suggestionBlockedReason(reading(mgDl = Double.NaN), true, now))
    }

    @Test
    fun timestampsMustExistAndNotLieInTheFuture() {
        assertNull(BolusCalculator.acceptedTimestamp(null, now))
        assertNull(BolusCalculator.acceptedTimestamp(-1L, now))
        assertNull(BolusCalculator.acceptedTimestamp(now + 2 * 60_000L, now))
        assertEquals(now + 30_000L, BolusCalculator.acceptedTimestamp(now + 30_000L, now))
        assertEquals(now - 1_000L, BolusCalculator.acceptedTimestamp(now - 1_000L, now))
    }

    /** Same vectors as tests/bolusWizard.test.ts, so both calculators stay identical. */
    @Test
    fun matchesSharedTypeScriptVectors() {
        val file = listOf("../../src/bolus/bolus-vectors.json", "../src/bolus/bolus-vectors.json")
            .map(::File)
            .first { it.exists() }
        val root = JSONObject(file.readText())
        val p = root.getJSONObject("profile")
        val profile = BolusProfile(
            icrGramsPerUnit = p.getDouble("icrGramsPerUnit"),
            isfMgDlPerUnit = p.getDouble("isfMgDlPerUnit"),
            targetBgMgDl = p.getDouble("targetBgMgDl"),
            pumpStepUnits = p.getDouble("pumpStepUnits"),
            maxBolusUnits = p.getDouble("maxBolusUnits"),
            lowGuardMgDl = p.getInt("lowGuardMgDl"),
        )
        val cases = root.getJSONArray("cases")
        for (i in 0 until cases.length()) {
            val c = cases.getJSONObject(i)
            val res = BolusCalculator.calculate(
                carbsGrams = c.getInt("carbsGrams"),
                currentBgMgDl = c.getDouble("currentBgMgDl"),
                iobUnits = c.getDouble("iobUnits"),
                cobGrams = c.getDouble("cobGrams"),
                profile = profile,
            )
            val name = c.getString("name")
            assertEquals(name, c.getDouble("expectedUnits"), res.recommendedUnits, 0.005)
            assertEquals(name, c.getBoolean("blocked"), res.blockedByHypo)
            assertEquals(name, c.getBoolean("capped"), res.cappedByMaxBolus)
        }
    }
}
