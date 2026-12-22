package com.ortinga.sbrp.car

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Typeface
import android.view.Surface
import androidx.car.app.AppManager
import androidx.car.app.CarContext
import androidx.car.app.SurfaceCallback
import androidx.car.app.SurfaceContainer
import com.ortinga.sbrp.model.AppPreferences
import com.ortinga.sbrp.model.EvRouteSummary
import com.ortinga.sbrp.model.GlucoseReading
import com.ortinga.sbrp.model.GlucoseTrend
import com.ortinga.sbrp.route.CarDynamicPlanner

/**
 * Draws directly onto the Android Auto NavigationTemplate Surface (12.9" VW ID.3 display):
 * - Dark high-contrast EV corridor canvas
 * - Large, unmistakable AAPS / Nightscout Blood Glucose HUD overlay (always visible alongside media apps!)
 * - ID.3 Battery SoC & Next Fast Charger pill
 */
class CarHudSurfaceRenderer(
    private val carContext: CarContext,
    private val prefs: AppPreferences,
) : SurfaceCallback {

    private var surface: Surface? = null
    private var visibleArea: Rect = Rect()
    private var width: Int = 0
    private var height: Int = 0

    private var currentGlucose: GlucoseReading? = null
    private var currentRoute: EvRouteSummary? = null

    fun attach() {
        carContext.getCarService(AppManager::class.java).setSurfaceCallback(this)
    }

    fun updateState(glucose: GlucoseReading?, route: EvRouteSummary?) {
        currentGlucose = glucose
        currentRoute = route
        renderFrame()
    }

    override fun onSurfaceAvailable(surfaceContainer: SurfaceContainer) {
        surface = surfaceContainer.surface
        width = surfaceContainer.width
        height = surfaceContainer.height
        renderFrame()
    }

    override fun onVisibleAreaChanged(visibleArea: Rect) {
        this.visibleArea = visibleArea
        renderFrame()
    }

    override fun onStableAreaChanged(stableArea: Rect) {
        renderFrame()
    }

    override fun onSurfaceDestroyed(surfaceContainer: SurfaceContainer) {
        surface = null
    }

    fun renderFrame() {
        val targetSurface = surface ?: return
        if (!targetSurface.isValid || width <= 0 || height <= 0) return

        val canvas: Canvas = try {
            targetSurface.lockHardwareCanvas()
        } catch (_: Throwable) {
            return
        }

        try {
            drawBackgroundAndRoute(canvas)
            drawGlucoseHudCard(canvas)
            drawBatteryCard(canvas)
        } finally {
            targetSurface.unlockCanvasAndPost(canvas)
        }
    }

    private fun drawBackgroundAndRoute(canvas: Canvas) {
        // Midnight automotive dark canvas
        canvas.drawColor(Color.parseColor("#07101f"))

        val gridPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#1e293b")
            strokeWidth = 2f
            style = Paint.Style.STROKE
        }
        val step = 72f
        var x = 0f
        while (x < width) {
            canvas.drawLine(x, 0f, x, height.toFloat(), gridPaint)
            x += step
        }
        var y = 0f
        while (y < height) {
            canvas.drawLine(0f, y, width.toFloat(), y, gridPaint)
            y += step
        }

        // Glowing EV route line
        val routePath = Path().apply {
            moveTo(width * 0.12f, height * 0.80f)
            cubicTo(
                width * 0.32f,
                height * 0.68f,
                width * 0.56f,
                height * 0.44f,
                width * 0.88f,
                height * 0.25f,
            )
        }
        val glowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.argb(65, 16, 185, 129)
            strokeWidth = 24f
            style = Paint.Style.STROKE
            strokeCap = Paint.Cap.ROUND
        }
        val linePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#10b981")
            strokeWidth = 9f
            style = Paint.Style.STROKE
            strokeCap = Paint.Cap.ROUND
        }
        canvas.drawPath(routePath, glowPaint)
        canvas.drawPath(routePath, linePaint)

        // Charger marker along route
        val chargerPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#f59e0b")
            style = Paint.Style.FILL
        }
        canvas.drawCircle(width * 0.54f, height * 0.49f, 18f, chargerPaint)

        // Car marker
        val carHalo = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.argb(75, 56, 189, 248)
        }
        val carDot = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#38bdf8")
        }
        canvas.drawCircle(width * 0.30f, height * 0.67f, 26f, carHalo)
        canvas.drawCircle(width * 0.30f, height * 0.67f, 11f, carDot)
    }

    private fun drawGlucoseHudCard(canvas: Canvas) {
        val rightEdge = if (visibleArea.right > 0) visibleArea.right.toFloat() else width.toFloat()
        val topEdge = if (visibleArea.top > 0) visibleArea.top.toFloat() else 0f

        val cardW = 310f
        val cardH = 156f
        val margin = 24f
        val rect = RectF(
            rightEdge - cardW - margin,
            topEdge + margin,
            rightEdge - margin,
            topEdge + margin + cardH,
        )

        val reading = currentGlucose
        val isHypo = reading != null && reading.mgDl <= prefs.lowThresholdMgDl
        val isFastDropNearLow = reading != null &&
            reading.mgDl <= prefs.lowThresholdMgDl + 20 &&
            (reading.trend == GlucoseTrend.SINGLE_DOWN || reading.trend == GlucoseTrend.DOUBLE_DOWN)
        val isHyper = reading != null && reading.mgDl >= prefs.highThresholdMgDl

        val bgColor = when {
            reading == null -> Color.parseColor("#1e293b")
            isHypo -> Color.parseColor("#e11d48")
            isFastDropNearLow || isHyper -> Color.parseColor("#f59e0b")
            else -> Color.parseColor("#059669")
        }
        val fgColor = if (isFastDropNearLow || isHyper) Color.parseColor("#020617") else Color.WHITE

        val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = bgColor }
        val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.argb(180, 255, 255, 255)
            style = Paint.Style.STROKE
            strokeWidth = 3f
        }
        canvas.drawRoundRect(rect, 26f, 26f, bgPaint)
        canvas.drawRoundRect(rect, 26f, 26f, borderPaint)

        val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = fgColor
            textSize = 22f
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
            alpha = 225
        }
        val valuePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = fgColor
            textSize = 68f
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        }
        val subPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = fgColor
            textSize = 23f
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        }

        if (reading == null) {
            canvas.drawText("AAPS / CGM", rect.left + 22f, rect.top + 38f, labelPaint)
            canvas.drawText("--", rect.left + 22f, rect.top + 108f, valuePaint)
            canvas.drawText("Warte auf Wert...", rect.left + 22f, rect.bottom - 18f, subPaint)
            return
        }

        val unitStr = if (prefs.useMmol) "mmol/L" else "mg/dL"
        val ageMin = reading.ageMinutes()
        canvas.drawText("${reading.source} • vor ${ageMin}m", rect.left + 22f, rect.top + 36f, labelPaint)
        canvas.drawText(
            "${reading.formattedValue(prefs.useMmol)} ${reading.trend.arrow}",
            rect.left + 20f,
            rect.top + 104f,
            valuePaint,
        )

        val iobPart = reading.iobUnits?.let { " • IOB ${String.format("%.1f", it)}U" } ?: ""
        canvas.drawText(
            "${reading.formattedDelta(prefs.useMmol)} $unitStr$iobPart",
            rect.left + 22f,
            rect.bottom - 18f,
            subPaint,
        )
    }

    private fun drawBatteryCard(canvas: Canvas) {
        val route = currentRoute ?: return
        val rightEdge = if (visibleArea.right > 0) visibleArea.right.toFloat() else width.toFloat()
        val bottomEdge = if (visibleArea.bottom > 0) visibleArea.bottom.toFloat() else height.toFloat()

        val charging = CarDynamicPlanner.evaluateChargingState(route)
        val cardW = if (charging != null) 380f else 310f
        val cardH = 88f
        val margin = 24f
        val rect = RectF(
            rightEdge - cardW - margin,
            bottomEdge - cardH - margin,
            rightEdge - margin,
            bottomEdge - margin,
        )

        val borderColor = when {
            charging?.readyToContinue == true -> Color.parseColor("#34d399")
            charging != null -> Color.parseColor("#f59e0b")
            else -> Color.parseColor("#10b981")
        }
        val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(235, 15, 23, 42) }
        val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = borderColor
            style = Paint.Style.STROKE
            strokeWidth = 3f
        }
        canvas.drawRoundRect(rect, 20f, 20f, bgPaint)
        canvas.drawRoundRect(rect, 20f, 20f, borderPaint)

        val mainPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = borderColor
            textSize = 27f
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        }
        val subPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#cbd5e1")
            textSize = 21f
        }

        if (charging != null) {
            val headline = if (charging.readyToContinue) {
                "✓ Genug geladen (${charging.currentSocPct}%) — Weiter!"
            } else {
                "⚡ Lädt: ${charging.currentSocPct}% → Ziel ${charging.targetSocPct}%"
            }
            val kwStr = charging.livePowerKw?.let { " • ${it.toInt()} kW" } ?: ""
            val sub = if (charging.readyToContinue) {
                "Ziel-SoC erreicht • ${charging.stationName}"
            } else {
                "noch ~${charging.remainingMinutes} Min$kwStr • ${charging.stationName}"
            }
            canvas.drawText(headline, rect.left + 18f, rect.top + 38f, mainPaint)
            canvas.drawText(sub, rect.left + 18f, rect.bottom - 18f, subPaint)
            return
        }

        canvas.drawText(
            "ID.3 Akku: ${route.currentSocPct}% → Ziel ${route.arrivalSocPct}%",
            rect.left + 18f,
            rect.top + 38f,
            mainPaint,
        )
        val stopTxt = route.nextChargerName?.let {
            "⚡ $it (${route.nextChargerDistanceKm?.toInt() ?: 0} km)"
        } ?: "Kein Ladestopp nötig"
        canvas.drawText(stopTxt, rect.left + 18f, rect.bottom - 18f, subPaint)
    }
}
