package com.ortinga.sbrp.car

import androidx.car.app.CarContext
import androidx.car.app.CarToast
import androidx.car.app.Screen
import androidx.car.app.model.Action
import androidx.car.app.model.ActionStrip
import androidx.car.app.model.CarColor
import androidx.car.app.model.ItemList
import androidx.car.app.model.ListTemplate
import androidx.car.app.model.MessageTemplate
import androidx.car.app.model.ParkedOnlyOnClickListener
import androidx.car.app.model.Row
import androidx.car.app.model.Template
import com.ortinga.sbrp.glucose.AapsRemoteClient
import com.ortinga.sbrp.glucose.BolusCalculation
import com.ortinga.sbrp.glucose.BolusCalculator
import com.ortinga.sbrp.glucose.BolusProfile
import com.ortinga.sbrp.glucose.GlucoseRepository
import com.ortinga.sbrp.model.AppPreferences
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner

/**
 * Car-UI carb logger and optional Bolus Wizard (ICR + ISF + target BG + IOB).
 *
 * - Default (`directInsulinDeliveryEnabled == false`): logs carbs only (`Carb Correction`);
 *   bolus suggestion is informational only.
 * - Opt-in (`directInsulinDeliveryEnabled == true` in phone Settings): allows sending
 *   calculated insulin + carbs after 2-step confirmation, strictly gated by fresh BG/IOB,
 *   loaded AAPS profile, hypo guard, max-bolus cap, and persisted duplicate guard.
 * - Every action that changes or sends insulin is parked-only, and the dose is recomputed
 *   and re-validated at the moment of sending.
 */
class BolusWizardScreen(carContext: CarContext) : Screen(carContext) {

    private val prefs = AppPreferences(carContext)
    private val remoteClient = AapsRemoteClient(prefs)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    private var profile: BolusProfile = BolusProfile(
        lowGuardMgDl = prefs.lowThresholdMgDl,
        maxBolusUnits = prefs.maxCarBolusUnits,
    )
    private var profileLoaded: Boolean = false
    private var carbsGrams: Int = 15
    private var manualAdjustUnits: Double = 0.0
    private var confirmStep: Boolean = false
    private var sending: Boolean = false

    init {
        lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onDestroy(owner: LifecycleOwner) {
                scope.cancel()
            }
        })
        scope.launch {
            val res = remoteClient.fetchActiveProfile()
            profile = res.profile.copy(
                maxBolusUnits = minOf(res.profile.maxBolusUnits, prefs.maxCarBolusUnits),
            )
            profileLoaded = res.loaded
            invalidate()
        }
    }

    private fun computeActiveCalculation(): Pair<BolusCalculation?, String?> {
        val reading = GlucoseRepository.latestGlucose.value
        val blocked = BolusCalculator.suggestionBlockedReason(reading, profileLoaded)
        if (blocked != null || reading == null) {
            return null to (blocked ?: "kein BZ-Wert")
        }
        val calc = BolusCalculator.calculate(
            carbsGrams = carbsGrams,
            currentBgMgDl = reading.mgDl,
            iobUnits = reading.iobUnits ?: Double.NaN,
            cobGrams = reading.cobGrams ?: 0.0,
            profile = profile.copy(
                maxBolusUnits = minOf(profile.maxBolusUnits, prefs.maxCarBolusUnits),
            ),
            manualAdjustUnits = if (prefs.directInsulinDeliveryEnabled) manualAdjustUnits else 0.0,
        )
        return calc to null
    }

    private fun suggestionText(): String {
        val directEnabled = prefs.directInsulinDeliveryEnabled
        val reading = GlucoseRepository.latestGlucose.value
        val (calc, blockedReason) = computeActiveCalculation()
        if (blockedReason != null || calc == null || reading == null) {
            return "Kein Bolus-Vorschlag: ${blockedReason ?: "kein BZ-Wert"}"
        }
        val unitStr = if (prefs.useMmol) "mmol/L" else "mg/dL"
        val bg = "BZ ${reading.formattedValue(prefs.useMmol)} $unitStr"
        if (calc.blockedByHypo) return "$bg • Hypo-Schutz: kein Insulin"
        val modeSuffix = if (directEnabled) {
            " (Direktabgabe AKTIV)"
        } else {
            " (nur Info — Direktabgabe in Settings AUS)"
        }
        val capSuffix = if (calc.cappedByMaxBolus) " • Max-Bolus erreicht" else ""
        return "$bg • Vorschlag ${String.format("%.2f", calc.recommendedUnits)} U$modeSuffix$capSuffix"
    }

    private fun recentEntryHint(): String? {
        val ageMin = (System.currentTimeMillis() - prefs.lastCarbEntryMs) / 60_000L
        return if (prefs.lastCarbEntryMs > 0 && ageMin < 30) {
            val bolusPart = if (prefs.lastBolusUnits > 0.0) {
                "${String.format("%.2f", prefs.lastBolusUnits)} U / "
            } else {
                ""
            }
            "Zuletzt vor $ageMin Min.: ${bolusPart}${prefs.lastCarbEntryGrams} g erfasst"
        } else {
            null
        }
    }

    override fun onGetTemplate(): Template {
        if (confirmStep) return confirmTemplate()

        val directEnabled = prefs.directInsulinDeliveryEnabled
        val (calc, _) = computeActiveCalculation()
        val activeUnits = if (directEnabled && calc != null && !calc.blockedByHypo) {
            calc.recommendedUnits
        } else {
            0.0
        }

        val primaryTitle = if (directEnabled && activeUnits > 0.0) {
            "Senden: ${String.format("%.2f", activeUnits)} U + $carbsGrams g KH →"
        } else {
            "Erfassen: $carbsGrams g KH →"
        }

        val listBuilder = ItemList.Builder()
            .addItem(
                Row.Builder()
                    .setTitle(primaryTitle)
                    .addText(suggestionText())
                    .setOnClickListener { openConfirm() }
                    .build(),
            )
            .addItem(carbRow("+5 g KH (z. B. Kaffee mit Milch)", 5))
            .addItem(carbRow("+15 g KH (z. B. Traubenzucker / kleiner Snack)", 15))
            .addItem(carbRow("+30 g KH (z. B. Semmel / Riegel / Getränk)", 30))

        if (directEnabled && calc != null && !calc.blockedByHypo) {
            listBuilder.addItem(
                Row.Builder()
                    .setTitle("Bolus feinjustieren (-0,25 U / akt. ${String.format("%+.2f", manualAdjustUnits)} U, nur im Stand)")
                    .setOnClickListener(
                        ParkedOnlyOnClickListener.create {
                            manualAdjustUnits = (manualAdjustUnits - 0.25).coerceAtLeast(-3.0)
                            invalidate()
                        },
                    )
                    .build(),
            )
        } else {
            listBuilder.addItem(
                Row.Builder()
                    .setTitle("KH zurücksetzen (0 g)")
                    .setOnClickListener {
                        carbsGrams = 0
                        manualAdjustUnits = 0.0
                        invalidate()
                    }
                    .build(),
            )
        }

        listBuilder.addItem(
            Row.Builder()
                .setTitle("Original AAPS am Handy öffnen (nur im Stand)")
                .addText(
                    if (directEnabled) {
                        "Oder KH/Bolus zurücksetzen"
                    } else {
                        "Für Bolus-Abgabe direkt in AAPS"
                    },
                )
                .setOnClickListener(
                    ParkedOnlyOnClickListener.create {
                        val ok = remoteClient.openAapsOnPhone(carContext)
                        val txt = if (ok) "AAPS am Handy geöffnet" else "AAPS nicht gefunden"
                        CarToast.makeText(carContext, txt, CarToast.LENGTH_SHORT).show()
                    },
                )
                .build(),
        )

        val actionStrip = ActionStrip.Builder()
            .addAction(
                Action.Builder()
                    .setTitle("Reset")
                    .setOnClickListener {
                        carbsGrams = 0
                        manualAdjustUnits = 0.0
                        invalidate()
                    }
                    .build(),
            )
            .addAction(
                Action.Builder()
                    .setTitle(if (directEnabled && activeUnits > 0.0) "Prüfen →" else "Erfassen →")
                    .setOnClickListener { openConfirm() }
                    .build(),
            )
            .build()

        return ListTemplate.Builder()
            .setTitle(if (directEnabled) "Bolus-Wizard" else "KH erfassen")
            .setHeaderAction(Action.BACK)
            .setSingleList(listBuilder.build())
            .setActionStrip(actionStrip)
            .build()
    }

    private fun carbRow(title: String, grams: Int): Row =
        Row.Builder()
            .setTitle(title)
            .setOnClickListener {
                carbsGrams = (carbsGrams + grams).coerceAtMost(MAX_CARBS_GRAMS)
                invalidate()
            }
            .build()

    private fun openConfirm() {
        val directEnabled = prefs.directInsulinDeliveryEnabled
        val (calc, _) = computeActiveCalculation()
        val hasBolus = directEnabled && calc != null && !calc.blockedByHypo && calc.recommendedUnits > 0.0
        if (carbsGrams <= 0 && !hasBolus) {
            CarToast.makeText(carContext, "Erst Kohlenhydrate wählen", CarToast.LENGTH_SHORT).show()
            return
        }
        confirmStep = true
        invalidate()
    }

    private fun confirmTemplate(): Template {
        val directEnabled = prefs.directInsulinDeliveryEnabled
        val gramsToSend = carbsGrams
        val (calc, blockedReason) = computeActiveCalculation()
        val unitsToSend = if (directEnabled && blockedReason == null && calc != null && !calc.blockedByHypo) {
            calc.recommendedUnits
        } else {
            0.0
        }

        val summary = buildString {
            if (directEnabled && unitsToSend > 0.0) {
                append("⚡ ${String.format("%.2f", unitsToSend)} U Insulin + $gramsToSend g KH senden?\n")
                append(suggestionText())
            } else {
                append("$gramsToSend g Kohlenhydrate in Nightscout eintragen?\n")
                if (!directEnabled) {
                    append("Es wird kein Insulin abgegeben (in Einstellungen deaktiviert).\n")
                } else {
                    append("Insulin gesperrt (${blockedReason ?: "Hypo-Schutz / 0 U"}) — nur KH.\n")
                }
                append(suggestionText())
            }
            recentEntryHint()?.let { append("\n⚠ $it") }
        }

        val primaryBtnTitle = when {
            sending -> "Sende..."
            directEnabled && unitsToSend > 0.0 -> "✓ ${String.format("%.2f", unitsToSend)} U + ${gramsToSend}g senden"
            else -> "✓ $gramsToSend g eintragen"
        }

        return MessageTemplate.Builder(summary)
            .setTitle(if (directEnabled && unitsToSend > 0.0) "Bolus bestätigen" else "KH-Eintrag bestätigen")
            .setHeaderAction(Action.BACK)
            .addAction(
                Action.Builder()
                    .setTitle(primaryBtnTitle)
                    .setBackgroundColor(if (directEnabled && unitsToSend > 0.0) CarColor.YELLOW else CarColor.GREEN)
                    .setOnClickListener(
                        if (directEnabled && unitsToSend > 0.0) {
                            // Insulin is never sent while the car is moving.
                            ParkedOnlyOnClickListener.create { submit(unitsToSend, gramsToSend) }
                        } else {
                            androidx.car.app.model.OnClickListener { submit(0.0, gramsToSend) }
                        },
                    )
                    .build(),
            )
            .addAction(
                Action.Builder()
                    .setTitle(if (directEnabled && unitsToSend > 0.0 && gramsToSend > 0) "Nur ${gramsToSend}g KH" else "Zurück")
                    .setOnClickListener {
                        if (directEnabled && unitsToSend > 0.0 && gramsToSend > 0) {
                            if (sending) return@setOnClickListener
                            sending = true
                            invalidate()
                            scope.launch {
                                val res = remoteClient.sendCarbs(gramsToSend)
                                sending = false
                                val msg = res.getOrElse { "Fehler: ${it.message}" }
                                CarToast.makeText(carContext, msg, CarToast.LENGTH_LONG).show()
                                if (res.isSuccess) screenManager.pop() else invalidate()
                            }
                        } else {
                            confirmStep = false
                            invalidate()
                        }
                    }
                    .build(),
            )
            .build()
    }

    /**
     * Sends what the user confirmed. For insulin the dose is recomputed from the current
     * BG/IOB first: if any guard now blocks, or the dose moved since the confirm screen was
     * rendered, nothing is sent and the user has to confirm again.
     */
    private fun submit(confirmedUnits: Double, grams: Int) {
        if (sending) return
        if (confirmedUnits > 0.0) {
            val (calc, blockedReason) = computeActiveCalculation()
            val current = if (blockedReason == null && calc != null && !calc.blockedByHypo) calc.recommendedUnits else 0.0
            if (!prefs.directInsulinDeliveryEnabled || blockedReason != null ||
                kotlin.math.abs(current - confirmedUnits) > DOSE_TOLERANCE_UNITS
            ) {
                val why = blockedReason ?: "Dosis hat sich geändert (${String.format("%.2f", current)} U)"
                CarToast.makeText(carContext, "Nicht gesendet: $why. Bitte neu prüfen.", CarToast.LENGTH_LONG).show()
                invalidate()
                return
            }
        }
        sending = true
        invalidate()
        scope.launch {
            val res = if (confirmedUnits > 0.0) {
                remoteClient.sendBolusAndCarbs(confirmedUnits, grams)
            } else {
                remoteClient.sendCarbs(grams)
            }
            sending = false
            val msg = res.getOrElse { "Fehler: ${it.message}" }
            CarToast.makeText(carContext, msg, CarToast.LENGTH_LONG).show()
            if (res.isSuccess) {
                screenManager.pop()
            } else {
                invalidate()
            }
        }
    }

    private companion object {
        const val MAX_CARBS_GRAMS = 200
        const val DOSE_TOLERANCE_UNITS = 0.01
    }
}
