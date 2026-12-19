package dev.burfdeck.remote.pointer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class AimTest {
    private fun degrees(d: Double) = Math.toRadians(d)

    /**
     * The phone as the presenter holds it to point, screen up: its top tipped [up] degrees from
     * level, turned [left] about the upright, and twisted about its own long axis so its right edge
     * rises [rightUp] degrees.
     */
    private fun held(left: Double = 0.0, up: Double = 30.0, rightUp: Double = 0.0) =
        Turn.aboutUp(degrees(left)) * Turn.aboutX(degrees(up)) * Turn.aboutY(degrees(-rightUp))

    /** [turn] turned like a steering wheel, [clockwise] degrees as seen looking at the screen. */
    private fun steered(turn: Turn, clockwise: Double) = turn * Turn.aboutUp(degrees(-clockwise))

    private fun assertAt(across: Double, down: Double, actual: Pair<Double, Double>) {
        assertEquals("across", across, actual.first, 1e-6)
        assertEquals("down", down, actual.second, 1e-6)
    }

    private val aim = Aim().apply { centre(held()) }

    @Test
    fun theOrientationWhenTurnedOnIsTheMiddle() {
        assertAt(0.5, 0.5, aim.position(held()))
    }

    @Test
    fun nothingIsAimedBeforeAMiddleIsTaken() {
        assertAt(0.5, 0.5, Aim().position(held(left = 15.0)))
    }

    @Test
    fun twentyDegreesEitherWayReachesTheEdges() {
        assertAt(0.0, 0.5, aim.position(held(left = 20.0)))
        assertAt(1.0, 0.5, aim.position(held(left = -20.0)))
        assertAt(0.5, 0.0, aim.position(held(up = 50.0)))
        assertAt(0.5, 1.0, aim.position(held(up = 10.0)))
    }

    @Test
    fun halfwayIsHalfwayToTheEdge() {
        assertAt(0.75, 0.25, aim.position(held(left = -10.0, up = 40.0)))
    }

    @Test
    fun beyondTheEdgesTheDotStaysAtTheEdge() {
        assertAt(0.0, 0.0, aim.position(held(left = 45.0, up = 80.0)))
        assertAt(1.0, 1.0, aim.position(held(left = -170.0, up = -40.0)))
    }

    @Test
    fun turningIsReadTheSameHoweverSteeplyThePhoneIsHeld() {
        for (up in listOf(0.0, 45.0, 75.0)) {
            val steep = Aim().apply { centre(held(up = up)) }
            assertAt(0.75, 0.5, steep.position(held(left = -10.0, up = up)))
        }
    }

    @Test
    fun turningFarRoundTheBackDoesNotWrapToTheOtherEdge() {
        // 190 degrees right is 170 degrees left; either way the dot is at an edge, never the middle.
        val (across, _) = aim.position(held(left = -190.0))
        assertEquals(0.0, across, 1e-6)
    }

    @Test
    fun reCentringTakesTheOrientationNowAsTheMiddle() {
        aim.centre(held(left = 30.0, up = 10.0))
        assertAt(0.5, 0.5, aim.position(held(left = 30.0, up = 10.0)))
        assertAt(0.75, 0.5, aim.position(held(left = 20.0, up = 10.0)))
    }

    @Test
    fun readsAndroidsFourPartAndThreePartVectors() {
        val turn = held(left = 12.0)
        val four = Turn.fromSensor(floatArrayOf(turn.x.toFloat(), turn.y.toFloat(), turn.z.toFloat(), turn.w.toFloat()))
        val three = Turn.fromSensor(floatArrayOf(turn.x.toFloat(), turn.y.toFloat(), turn.z.toFloat()))
        assertEquals(turn.w, four.w, 1e-6)
        assertEquals(turn.w, three.w, 1e-6)
    }

    // The twist's direction was chosen on a phone (Aim says why): raising the right edge moves the dot left.

    @Test
    fun raisingTheRightEdgeMovesTheDotLeftAtAnyTilt() {
        for (up in listOf(0.0, 26.0, 30.0, 60.0)) {
            val steep = Aim().apply { centre(held(up = up)) }
            val rightUp = held(up = up, rightUp = 10.0)
            // Checked against Android's own description of the rotation vector, not only these helpers.
            assertTrue("the right edge has gone up", rightUp.rightEdgeHeight() > 0)
            assertAt(0.25, 0.5, steep.position(rightUp))
            assertAt(0.75, 0.5, steep.position(held(up = up, rightUp = -10.0)))
        }
    }

    @Test
    fun swingingTheTopRightMovesTheDotRightAtAnyTilt() {
        for (up in listOf(0.0, 26.0, 30.0, 60.0)) {
            val steep = Aim().apply { centre(held(up = up)) }
            assertAt(0.75, 0.5, steep.position(held(left = -10.0, up = up)))
            assertAt(0.25, 0.5, steep.position(held(left = 10.0, up = up)))
        }
    }

    @Test
    fun aSwingAndATwistOfTheSameAngleCountTheSame() {
        for (up in listOf(0.0, 26.0, 60.0)) {
            val steep = Aim().apply { centre(held(up = up)) }
            // Five degrees of each, both to the right, make ten.
            assertAt(0.75, 0.5, steep.position(held(left = -5.0, up = up, rightUp = -5.0)))
            // Ten of each, one each way, cancel.
            assertAt(0.5, 0.5, steep.position(held(left = -10.0, up = up, rightUp = 10.0)))
            // A twist leaves the top where it was, so the dot moves only up and down with the tip.
            assertAt(0.25, 0.375, steep.position(held(left = 0.0, up = up + 5.0, rightUp = 10.0)))
        }
    }

    @Test
    fun aSteeringWheelTurnClockwiseMovesTheDotRightAndALittleDown() {
        // Turning the phone like a steering wheel is a bit of a swing to the right and a bit of a
        // twist that lowers the right edge, which both move the dot right; the top
        // also dips a little. At 26 degrees, 10 degrees clockwise moves the dot 16 degrees' worth
        // right; at 60 degrees, 36, past the edge.
        val at26 = Aim().apply { centre(held(up = 26.0)) }
        val (across26, down26) = at26.position(steered(held(up = 26.0), clockwise = 10.0))
        assertEquals(0.898, across26, 0.002)
        assertEquals(0.511, down26, 0.002)
        val at60 = Aim().apply { centre(held(up = 60.0)) }
        val (across60, down60) = at60.position(steered(held(up = 60.0), clockwise = 10.0))
        assertEquals(1.0, across60, 1e-6)
        assertEquals(0.537, down60, 0.002)
    }

    @Test
    fun readingsFromARealPhoneMoveTheDotAsChosen() {
        // Read from a Pixel held like a remote, top tipped up about 26 degrees (x, y, z, w as
        // Android gives them). After the middle, three twists that lower the right edge further
        // and further, with the top's heading moving under 3 degrees; then one that raises it.
        fun reading(x: Float, y: Float, z: Float, w: Float) = Turn.fromSensor(floatArrayOf(x, y, z, w))
        val user = Aim().apply { centre(reading(0.17f, -0.15f, -0.69f, 0.69f)) }
        val lower = reading(0.25f, -0.10f, -0.66f, 0.70f)
        assertTrue(lower.rightEdgeHeight() < 0)
        assertEquals(0.757, user.position(lower).first, 0.01)
        assertEquals(0.977, user.position(reading(0.33f, -0.04f, -0.61f, 0.72f)).first, 0.01)
        assertEquals(1.0, user.position(reading(0.35f, -0.02f, -0.60f, 0.72f)).first, 1e-6)
        val higher = reading(0.16f, -0.23f, -0.69f, 0.66f)
        assertTrue(higher.rightEdgeHeight() > 0)
        assertEquals(0.327, user.position(higher).first, 0.01)
    }

    @Test
    fun theSteeperTheTopTheMoreARollOfTheForearmMovesTheDot() {
        // The known cost of the twist's direction (Aim says why): one degree of roll about a level line pointing at
        // the screen moves the dot 1 degree's worth flat, about 1.6 at 26 degrees, 3.7 at 60.
        for ((up, worth) in listOf(0.0 to 1.0, 26.0 to 1.6, 60.0 to 3.73)) {
            val steep = Aim().apply { centre(held(up = up)) }
            val rolled = Turn.aboutY(degrees(1.0)) * held(up = up)
            assertEquals(0.5 + worth / 40, steep.position(rolled).first, 0.002)
        }
    }
}
