package com.ortinga.sbrp.route

import com.ortinga.sbrp.model.EvRouteSummary
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CarDynamicPlannerTest {

    private val baseRoute = EvRouteSummary(
        originLabel = "Graz",
        destinationLabel = "Wien",
        totalDistanceKm = 200.0,
        remainingDistanceKm = 200.0,
        etaMinutes = 130,
        currentSocPct = 80,
        arrivalSocPct = 22,
        nextChargerName = "IONITY Pinggau",
        nextChargerPowerKw = 350,
        nextChargerDistanceKm = 90.0,
        nextChargerArrivalSocPct = 18,
        nextChargerDepartureSocPct = 76,
        nextChargerChargeMin = 21,
        nextChargerLat = 47.44,
        nextChargerLng = 16.06,
        destinationLat = 48.2082,
        destinationLng = 16.3738,
        minChargerArrivalSocPct = 12,
        minDestinationSocPct = 15,
        expectedSocProfile = listOf(
            0.0 to 80,
            50.0 to 50,
            90.0 to 18,
            100.0 to 76,
            200.0 to 22,
        ),
        currentRoad = "A2 Richtung Wien",
    )

    @Test
    fun interpolatesExpectedSocAcrossSegments() {
        assertEquals(80, CarDynamicPlanner.interpolateExpectedSoc(baseRoute.expectedSocProfile, 0.0))
        assertEquals(65, CarDynamicPlanner.interpolateExpectedSoc(baseRoute.expectedSocProfile, 25.0))
        assertEquals(49, CarDynamicPlanner.interpolateExpectedSoc(baseRoute.expectedSocProfile, 150.0))
        assertEquals(22, CarDynamicPlanner.interpolateExpectedSoc(baseRoute.expectedSocProfile, 250.0))
        assertNull(CarDynamicPlanner.interpolateExpectedSoc(emptyList(), 25.0))
    }

    @Test
    fun estimatesDrivenDistanceFromGps() {
        // Near Graz (~145 km straight-line * 1.18 ~= 171 km remaining -> ~29 km driven)
        val drivenNearStart = CarDynamicPlanner.estimateDrivenKm(47.0707, 15.4395, baseRoute)
        assertTrue(drivenNearStart in 0.0..60.0)

        // At destination Wien -> full distance driven
        val drivenAtDest = CarDynamicPlanner.estimateDrivenKm(48.2082, 16.3738, baseRoute)
        assertEquals(200.0, drivenAtDest, 0.5)
    }

    @Test
    fun triggersSocLowAndRespectsCooldown() {
        val now = 1_000_000L
        // Expected at 25 km is 65%. Actual 59% -> delta -6% -> soc_low
        assertEquals(
            "soc_low",
            CarDynamicPlanner.shouldAutoReplan(
                nowMs = now,
                lastReplanMs = 0L,
                route = baseRoute,
                drivenKm = 25.0,
                actualSocPct = 59,
                autoEnabled = true,
            ),
        )

        // Within 4-min cooldown -> suppressed
        assertNull(
            CarDynamicPlanner.shouldAutoReplan(
                nowMs = now,
                lastReplanMs = now - CarDynamicPlanner.SOC_LOW_COOLDOWN_MS + 1_000L,
                route = baseRoute,
                drivenKm = 25.0,
                actualSocPct = 59,
                autoEnabled = true,
            ),
        )

        // Disabled in settings -> suppressed
        assertNull(
            CarDynamicPlanner.shouldAutoReplan(
                nowMs = now,
                lastReplanMs = 0L,
                route = baseRoute,
                drivenKm = 25.0,
                actualSocPct = 50,
                autoEnabled = false,
            ),
        )
    }

    @Test
    fun triggersSocSurplusOnlyWhenStopExistsAndNotNearDestination() {
        val now = 2_000_000L
        // Expected 65%, actual 73% (+8%) -> soc_surplus
        assertEquals(
            "soc_surplus",
            CarDynamicPlanner.shouldAutoReplan(
                nowMs = now,
                lastReplanMs = 0L,
                route = baseRoute,
                drivenKm = 25.0,
                actualSocPct = 73,
                autoEnabled = true,
            ),
        )

        // Without planned charger -> no surplus replan needed
        assertNull(
            CarDynamicPlanner.shouldAutoReplan(
                nowMs = now,
                lastReplanMs = 0L,
                route = baseRoute.copy(nextChargerName = null),
                drivenKm = 25.0,
                actualSocPct = 73,
                autoEnabled = true,
            ),
        )

        // While charging -> never auto-replan
        assertNull(
            CarDynamicPlanner.shouldAutoReplan(
                nowMs = now,
                lastReplanMs = 0L,
                route = baseRoute.copy(isCharging = true),
                drivenKm = 25.0,
                actualSocPct = 50,
                autoEnabled = true,
            ),
        )
    }

    @Test
    fun evaluatesLiveChargingProgressAndReadyToContinue() {
        assertNull(CarDynamicPlanner.evaluateChargingState(baseRoute.copy(isCharging = false)))

        val charging = CarDynamicPlanner.evaluateChargingState(
            baseRoute.copy(
                isCharging = true,
                currentSocPct = 42,
                chargingPowerKw = 75.0,
            ),
        )
        assertNotNull(charging)
        assertEquals("IONITY Pinggau", charging!!.stationName)
        assertEquals(76, charging.targetSocPct)
        assertFalse(charging.readyToContinue)
        assertTrue(charging.remainingMinutes in 10..30)

        val done = CarDynamicPlanner.evaluateChargingState(
            baseRoute.copy(
                isCharging = true,
                currentSocPct = 76,
                chargingPowerKw = 45.0,
            ),
        )
        assertNotNull(done)
        assertTrue(done!!.readyToContinue)
        assertEquals(0, done.remainingMinutes)
    }
}
