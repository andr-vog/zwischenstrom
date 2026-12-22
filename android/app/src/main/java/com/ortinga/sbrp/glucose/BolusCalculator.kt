package com.ortinga.sbrp.glucose

import com.ortinga.sbrp.model.GlucoseReading
import kotlin.math.max
import kotlin.math.round

data class BolusProfile(
    val icrGramsPerUnit: Double = 10.0,
    val isfMgDlPerUnit: Double = 40.0,
    val targetBgMgDl: Double = 110.0,
    val pumpStepUnits: Double = 0.05,
    val maxBolusUnits: Double = 8.0,
    val lowGuardMgDl: Int = 75,
)

data class BolusCalculation(
    val carbsUnits: Double,
    val bgCorrectionUnits: Double,
    val iobDeductionUnits: Double,
    val cobUnits: Double,
    val recommendedUnits: Double,
    val blockedByHypo: Boolean,
    val cappedByMaxBolus: Boolean,
)

object BolusCalculator {

    /** CGM values older than this are not used for a bolus suggestion. */
    const val MAX_BG_AGE_MS = 15 * 60_000L

    /** Clock skew tolerated between CGM source and phone; later timestamps are rejected. */
    const val MAX_FUTURE_SKEW_MS = 60_000L

    /** Plausible sensor range; values outside are treated as sensor errors. */
    const val MIN_PLAUSIBLE_MGDL = 20.0
    const val MAX_PLAUSIBLE_MGDL = 600.0

    fun isPlausibleMgDl(mgDl: Double): Boolean =
        mgDl.isFinite() && mgDl >= MIN_PLAUSIBLE_MGDL && mgDl <= MAX_PLAUSIBLE_MGDL

    /**
     * Accepts a source timestamp only when it exists and is not in the future.
     * A missing timestamp must never be replaced by "now": that would make any stale or
     * injected value look fresh and defeat [MAX_BG_AGE_MS].
     */
    fun acceptedTimestamp(timestampMs: Long?, nowMs: Long): Long? =
        timestampMs?.takeIf { it > 0L && it <= nowMs + MAX_FUTURE_SKEW_MS }

    /**
     * Returns why no bolus suggestion may be shown, or null when the inputs are trustworthy:
     * a fresh BG value, a known IOB and a profile actually loaded from Nightscout.
     * Missing data must never silently fall back to target BG or IOB = 0.
     */
    fun suggestionBlockedReason(
        reading: GlucoseReading?,
        profileLoaded: Boolean,
        nowMs: Long = System.currentTimeMillis(),
    ): String? = when {
        reading == null -> "kein BZ-Wert"
        !isPlausibleMgDl(reading.mgDl) -> "ungültiger BZ-Wert"
        reading.timestampMs > nowMs + MAX_FUTURE_SKEW_MS -> "BZ-Zeitstempel in der Zukunft"
        nowMs - reading.timestampMs > MAX_BG_AGE_MS -> "BZ-Wert ${reading.ageMinutes(nowMs)} Min. alt"
        reading.iobUnits == null || !reading.iobUnits.isFinite() -> "IOB unbekannt"
        (reading.iobMeasuredAtMs() ?: 0L) > nowMs + MAX_FUTURE_SKEW_MS -> "IOB-Zeitstempel in der Zukunft"
        nowMs - (reading.iobMeasuredAtMs() ?: 0L) > MAX_BG_AGE_MS -> "IOB-Wert veraltet"
        !profileLoaded -> "AAPS-Profil nicht geladen"
        else -> null
    }

    private fun roundToStep(value: Double, step: Double): Double {
        val safeStep = if (step > 0.0) step else 0.05
        return round(value / safeStep) * safeStep
    }

    /**
     * Standard AAPS-style Bolus Wizard formula:
     * (carbs / ICR) + ((currentBG - targetBG) / ISF) + (COB / ICR) - IOB
     */
    fun calculate(
        carbsGrams: Int,
        currentBgMgDl: Double,
        iobUnits: Double,
        cobGrams: Double,
        profile: BolusProfile,
        includeBgCorrection: Boolean = true,
        includeIob: Boolean = true,
        includeCob: Boolean = false,
        manualAdjustUnits: Double = 0.0,
    ): BolusCalculation {
        val icr = max(1.0, profile.icrGramsPerUnit)
        val isf = max(5.0, profile.isfMgDlPerUnit)

        val carbsUnits = max(0, carbsGrams) / icr
        val bgCorrUnits = if (includeBgCorrection) (currentBgMgDl - profile.targetBgMgDl) / isf else 0.0
        val cobUnits = if (includeCob) max(0.0, cobGrams) / icr else 0.0
        val iobDeduction = if (includeIob) -max(0.0, iobUnits) else 0.0

        val inputsValid = listOf(
            currentBgMgDl, iobUnits, cobGrams, manualAdjustUnits,
            profile.icrGramsPerUnit, profile.isfMgDlPerUnit, profile.targetBgMgDl, profile.maxBolusUnits,
        ).all { it.isFinite() }

        if (!inputsValid || currentBgMgDl <= profile.lowGuardMgDl) {
            return BolusCalculation(
                carbsUnits = carbsUnits,
                bgCorrectionUnits = bgCorrUnits,
                iobDeductionUnits = iobDeduction,
                cobUnits = cobUnits,
                recommendedUnits = 0.0,
                blockedByHypo = true,
                cappedByMaxBolus = false,
            )
        }

        val raw = carbsUnits + bgCorrUnits + cobUnits + iobDeduction + manualAdjustUnits
        var rounded = max(0.0, roundToStep(raw, profile.pumpStepUnits))
        var capped = false
        if (rounded > profile.maxBolusUnits) {
            rounded = roundToStep(profile.maxBolusUnits, profile.pumpStepUnits)
            capped = true
        }

        return BolusCalculation(
            carbsUnits = carbsUnits,
            bgCorrectionUnits = bgCorrUnits,
            iobDeductionUnits = iobDeduction,
            cobUnits = cobUnits,
            recommendedUnits = rounded,
            blockedByHypo = false,
            cappedByMaxBolus = capped,
        )
    }
}
