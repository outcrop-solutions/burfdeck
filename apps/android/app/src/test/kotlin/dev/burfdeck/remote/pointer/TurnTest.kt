package dev.burfdeck.remote.pointer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The angles read from a turn, checked against Android's own description of the rotation vector
 * (SensorManager.getRotationMatrixFromVector): the turn carries the phone's axes, x to the right
 * of the screen, y to its top and z out of the screen, onto the world's, whose z points up. These
 * say nothing about which way the dot should go; [AimTest] does.
 */
class TurnTest {
    private fun degrees(d: Double) = Math.toRadians(d)

    /** Turned [left] about the upright, its top tipped [up], twisted about its long axis [rightDown]. */
    private fun held(left: Double = 0.0, up: Double = 30.0, rightDown: Double = 0.0) =
        Turn.aboutUp(degrees(left)) * Turn.aboutX(degrees(up)) * Turn.aboutY(degrees(rightDown))

    /** The readings were copied to two decimals, so they are scaled back to a turn's length of one. */
    private fun unit(t: Turn): Turn {
        val n = Math.sqrt(t.w * t.w + t.x * t.x + t.y * t.y + t.z * t.z)
        return Turn(t.w / n, t.x / n, t.y / n, t.z / n)
    }

    private fun assertDegrees(expected: Double, radians: Double) = assertEquals(expected, Math.toDegrees(radians), 1e-6)

    @Test
    fun aTwistTakesTheRightEdgeDownAndLeavesTheTopWhereItWas() {
        val twisted = held(up = 30.0, rightDown = 20.0)
        assertTrue(twisted.rightEdgeHeight() < 0)
        assertDegrees(30.0, twisted.topElevation())
        assertDegrees(0.0, twisted.topHeading())
        assertDegrees(20.0, twisted.twist())
    }

    @Test
    fun eachAngleIsReadOnItsOwnAtEveryElevation() {
        for (up in listOf(-30.0, 0.0, 30.0, 60.0, 80.0)) {
            val turn = held(left = 15.0, up = up, rightDown = -10.0)
            assertDegrees(up, turn.topElevation())
            assertDegrees(15.0, turn.topHeading())
            assertDegrees(-10.0, turn.twist())
            assertDegrees(25.0, turn.topLeftOrRightEdgeUp())
        }
    }

    @Test
    fun leftAndRightAreTheHeadingMinusTheTwistReadInOneStep() {
        // Real readings from a phone held like a remote (x, y, z, w as Android gives them).
        val readings = listOf(
            floatArrayOf(0.17f, -0.15f, -0.69f, 0.69f),
            floatArrayOf(0.33f, -0.04f, -0.61f, 0.72f),
            floatArrayOf(0.42f, -0.33f, -0.62f, 0.57f),
        )
        for (values in readings) {
            val turn = unit(Turn.fromSensor(values))
            var sum = turn.topHeading() - turn.twist()
            while (sum > Math.PI) sum -= 2 * Math.PI
            while (sum < -Math.PI) sum += 2 * Math.PI
            assertEquals(sum, turn.topLeftOrRightEdgeUp(), 1e-9)
        }
    }

    @Test
    fun leftAndRightStaySmoothWithTheTopPointingStraightDown() {
        // The heading and the twist each jump by half a turn as the top passes straight down;
        // read in one step, their difference does not.
        val down = held(left = 10.0, up = -90.0, rightDown = -5.0)
        assertDegrees(15.0, down.topLeftOrRightEdgeUp())
        val nudged = Turn.aboutY(degrees(0.5)) * down
        assertEquals(15.0, Math.toDegrees(nudged.topLeftOrRightEdgeUp()), 1.0)
    }
}
