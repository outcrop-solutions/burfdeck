package dev.burfdeck.remote.pointer

import kotlin.math.PI
import kotlin.math.asin
import kotlin.math.atan2
import kotlin.math.sqrt

/**
 * A turn in three dimensions, as Android's game rotation vector gives it: the turn that carries the
 * phone's own axes (x to the right of the screen, y to its top, z out of the screen) onto the
 * world's, whose z points up, away from the ground.
 */
data class Turn(val w: Double, val x: Double, val y: Double, val z: Double) {
    operator fun times(o: Turn) = Turn(
        w * o.w - x * o.x - y * o.y - z * o.z,
        w * o.x + x * o.w + y * o.z - z * o.y,
        w * o.y - x * o.z + y * o.w + z * o.x,
        w * o.z + x * o.y - y * o.x + z * o.w,
    )

    /** The opposite turn. */
    fun undo() = Turn(w, -x, -y, -z)

    /** How high the top of the phone points, in radians: 0 level, up to π/2 straight up. */
    fun topElevation(): Double {
        // The world's z of the phone's y axis, from the turn's rotation matrix.
        val up = 2 * (y * z + w * x)
        return asin(up.coerceIn(-1.0, 1.0))
    }

    /**
     * What the pointer reads as left and right ([Aim] says why): the heading of the top minus the
     * twist, in radians, so positive when the top swings left or the right edge goes up. Only
     * differences of it mean anything; [Aim] takes them from the middle.
     *
     * It is worked out in one step, as 2·atan2(z − y, w − x), rather than as [topHeading] minus
     * [twist]: the two are the same everywhere else, but each of those alone jumps by half a turn as
     * the top passes straight up or down, which would throw the dot to the edge. This one is
     * smooth everywhere but straight up, where it has no value: there a twist about the long axis
     * and a turn about the upright are the same motion, and this counts them in opposite
     * directions, so the nearer the top is to straight up, the more a small roll of the wrist
     * moves it.
     */
    fun topLeftOrRightEdgeUp(): Double = 2 * atan2(z - y, w - x)

    /**
     * Which way the top of the phone points across the room, in radians, positive to the left (anticlockwise
     * seen from above). Meaningless when the top points nearly straight up or down.
     */
    fun topHeading(): Double = atan2(-2 * (x * y - w * z), 1 - 2 * (x * x + z * z))

    /**
     * How far the phone is twisted about its own long axis, in radians, positive when the right edge goes
     * down (with the screen up). Meaningless when the top points nearly straight up or down.
     */
    fun twist(): Double = atan2(-2 * (x * z - w * y), 1 - 2 * (x * x + y * y))

    /** How high the phone's right edge is: the world's z of the phone's x axis, from -1 to 1. */
    fun rightEdgeHeight(): Double = 2 * (x * z - w * y)

    companion object {
        /**
         * From Android's rotation vector sensor values: x, y and z, and, on most phones, the fourth
         * part; worked out from the other three when it is missing.
         */
        fun fromSensor(values: FloatArray): Turn {
            val x = values[0].toDouble()
            val y = values[1].toDouble()
            val z = values[2].toDouble()
            val w = if (values.size >= 4) values[3].toDouble() else sqrt((1 - x * x - y * y - z * z).coerceAtLeast(0.0))
            return Turn(w, x, y, z)
        }

        /** A turn of [radians] about the world's up axis: positive is to the left, seen from above. */
        fun aboutUp(radians: Double) = Turn(kotlin.math.cos(radians / 2), 0.0, 0.0, kotlin.math.sin(radians / 2))

        /**
         * A turn of [radians] about the world's y axis. Put on the right of a turn instead, it is about
         * the phone's own long axis: positive takes its right edge down, with the screen up.
         */
        fun aboutY(radians: Double) = Turn(kotlin.math.cos(radians / 2), 0.0, kotlin.math.sin(radians / 2), 0.0)

        /** A turn of [radians] about the world's x axis: positive tips the top of a level phone up. */
        fun aboutX(radians: Double) = Turn(kotlin.math.cos(radians / 2), kotlin.math.sin(radians / 2), 0.0, 0.0)

        val LEVEL = Turn(1.0, 0.0, 0.0, 0.0)
    }
}

/**
 * Turns the phone's orientation into where the pointer's dot is on the room's slide, as fractions
 * across and down (issue 237).
 *
 * The orientation when the pointer is turned on, or at Re-centre, is the middle of the slide.
 * [reach] either way (about 20 degrees) reaches the edge, and beyond that the dot stays at the
 * edge, so a hand that overshoots does not lose the dot. Up and down are read as the change in how
 * high the top of the phone points: tipping the top up moves the dot up.
 *
 * Left and right count two motions, one for one, so the same angle of either moves the dot the
 * same distance. Swinging the top of the phone left or right moves the dot the same way. Twisting
 * the phone about its own long axis moves it too: raising the right edge moves the dot left, and
 * raising the left edge moves it right.
 *
 * Why both motions are read, and what went wrong before. The presenter holds the phone like a
 * remote, screen up and top tipped up about 26 degrees, and moves the dot sideways as much by
 * twisting the wrist as by swinging the top. Left and right used to be read as the turn about the
 * upright only. A twist about the phone's long axis, which is tipped up, is partly a turn about
 * the upright (the sine of the tilt, 0.44 at 26 degrees), so the twist leaked in at under half
 * strength, and in a direction nobody chose: raising the right edge moved the dot right. Now the
 * swing of the top (its heading) and the twist are read separately, each exactly, at any tilt,
 * and added with the direction chosen for each.
 *
 * Why the twist runs this way. Both directions were tried on a phone (December 2026). With
 * raising the right edge moving the dot left, swinging and twisting together draw the way the
 * presenter expects; the other way, they fight each other.
 *
 * What it costs when the phone points steeply. A phone pointing straight up cannot tell a twist
 * from a turn about the upright: they are the same motion. This reading counts them in opposite
 * directions, so the steeper the top, the more a motion that is a bit of both (a roll of the
 * forearm, or turning the phone like a steering wheel) moves the dot: about 1.6 times its angle at
 * 26 degrees, 3.7 times at 60, 11 at 80, and without limit straight up. A pure swing or a pure
 * twist still reads exactly at any tilt, and nobody points at a slide with the phone's top aimed
 * at the ceiling. Had the twist gone the other way, the reading would be steady at every angle;
 * the presenter's hand chose this one.
 *
 * The game rotation vector is used, not the ordinary one: it leaves out the compass, so a steel
 * lectern or a laptop's magnets near the phone cannot make the dot jump. It drifts slowly about the
 * upright instead, which Re-centre puts right.
 */
class Aim(private val reach: Double = DEFAULT_REACH) {
    private var middle: Turn? = null
    private var middleElevation = 0.0
    private var middleLeft = 0.0

    /** Takes [now] as the middle of the slide. */
    fun centre(now: Turn) {
        middle = now
        middleElevation = now.topElevation()
        middleLeft = now.topLeftOrRightEdgeUp()
    }

    /** Where the dot is for [now]; the middle until a middle has been taken. */
    fun position(now: Turn): Pair<Double, Double> {
        if (middle == null) return 0.5 to 0.5
        // Taken the short way round, so swinging far round the back leaves the dot at an edge
        // rather than wrapping it to the other one.
        var turnedLeft = now.topLeftOrRightEdgeUp() - middleLeft
        while (turnedLeft > PI) turnedLeft -= 2 * PI
        while (turnedLeft < -PI) turnedLeft += 2 * PI
        val tippedUp = now.topElevation() - middleElevation
        val across = 0.5 - turnedLeft / (2 * reach)
        val down = 0.5 - tippedUp / (2 * reach)
        return across.coerceIn(0.0, 1.0) to down.coerceIn(0.0, 1.0)
    }

    companion object {
        /** About 20 degrees either way reaches the slide's edge. */
        val DEFAULT_REACH = Math.toRadians(20.0)
    }
}
