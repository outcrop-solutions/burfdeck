package dev.burfdeck.remote

import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PorterDuff
import android.graphics.PorterDuffColorFilter
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.drawable.AdaptiveIconDrawable
import android.graphics.drawable.Drawable
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.GraphicsMode
import java.io.File
import kotlin.math.hypot

/**
 * The launcher icon (issue 233), drawn by Robolectric's copy of Android's own drawing code from the
 * files `pnpm icons` writes (packages/design/src/android-icon.ts says how they are made).
 *
 * The files are generated, and a mistake in them would not stop the app building: a layer drawn too
 * big would have its slides clipped by a round launcher, and a cut-out wound the wrong way would
 * fill the mark in on themed icons, with nothing else to notice. So this draws each layer and looks
 * at chosen points. `pnpm android:screens` also saves the icon, cut to the shapes phones use, to
 * compare with the approved board "Phone / App icon (adaptive)".
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class LauncherIconTest {
    private val context = RuntimeEnvironment.getApplication()
    private val icon = context.getDrawable(R.mipmap.ic_launcher) as AdaptiveIconDrawable

    /** The layers' 108 dp, drawn at 4 pixels a dp, as the board is. */
    private val size = 432
    private val perDp = size / 108f

    private fun draw(drawable: Drawable?, tint: Int? = null): Bitmap {
        val layer = requireNotNull(drawable) { "the icon is missing a layer" }
        val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        layer.mutate()
        layer.setBounds(0, 0, size, size)
        layer.colorFilter = tint?.let { PorterDuffColorFilter(it, PorterDuff.Mode.SRC_IN) }
        layer.draw(Canvas(bitmap))
        return bitmap
    }

    /**
     * Where a point of the 192-unit App icon (design/app-icon.svg) lands, in pixels: the drawing is
     * scaled to 0.69 of the canvas and centred, as android-icon.ts lays it.
     */
    private fun at(unit: Float): Int {
        val scale = 108f / 192f * 0.69f
        return ((54f - 96f * scale + unit * scale) * perDp).toInt()
    }

    private fun alpha(bitmap: Bitmap, x: Float, y: Float): Int = Color.alpha(bitmap.getPixel(at(x), at(y)))

    @Test
    fun isAnAdaptiveIconWithAllThreeLayers() {
        assertNotNull("background", icon.background)
        assertNotNull("foreground", icon.foreground)
        assertNotNull("one-colour layer for themed icons", icon.monochrome)
        assertEquals("the tile's cobalt", 0xFF2F5BFF.toInt(), draw(icon.background).getPixel(size / 2, size / 2))
    }

    @Test
    fun slidesAndMarkStayInsideTheCircleNoLauncherCuts() {
        // Android promises only the middle 66 dp circle is never cut. Allow a pixel for the edges'
        // smoothing.
        val limit = 33f * perDp + 1f
        for (layer in listOf(icon.foreground, icon.monochrome)) {
            val bitmap = draw(layer)
            for (y in 0 until size) for (x in 0 until size) {
                if (Color.alpha(bitmap.getPixel(x, y)) == 0) continue
                val away = hypot(x + 0.5f - size / 2f, y + 0.5f - size / 2f)
                assertTrue("a drawn pixel at $x,$y is ${away / perDp} dp from the middle", away <= limit)
            }
        }
    }

    @Test
    fun foregroundIsTheSlidesAndMarkInTheirColours() {
        val bitmap = draw(icon.foreground)
        assertEquals("the front slide's cream", 0xFFF6EEDC.toInt(), bitmap.getPixel(at(40f), at(75f)))
        assertEquals("the J's ink", 0xFF141114.toInt(), bitmap.getPixel(at(79.2f), at(100f)))
        assertEquals("nothing outside the slides", 0, alpha(bitmap, 10f, 10f))
        // The back slide is cream at 35%, so only partly solid.
        val back = alpha(bitmap, 160f, 44f)
        assertTrue("the back slide is see-through in part: $back", back in 80..100)
    }

    @Test
    fun themedLayerIsTheSlidesWithTheMarkAndGapsCutOut() {
        val bitmap = draw(icon.monochrome)
        assertEquals("the front slide", 255, alpha(bitmap, 40f, 75f))
        assertEquals("the J's upright, cut out", 0, alpha(bitmap, 79.2f, 100f))
        assertEquals("the B's upright, cut out", 0, alpha(bitmap, 87.1f, 90f))
        assertEquals("the B's lower bowl, cut out", 0, alpha(bitmap, 115.3f, 111.7f))
        assertEquals("the J's dot, cut out", 0, alpha(bitmap, 58.7f, 129.4f))
        // Above the front slide (its top at 63), going up: the gap round it, the middle slide's
        // edge, the gap round the middle slide, and the back slide's edge.
        assertEquals("the gap round the front slide", 0, alpha(bitmap, 100f, 60f))
        assertEquals("the middle slide's edge", 255, alpha(bitmap, 100f, 54.5f))
        assertEquals("the gap round the middle slide", 0, alpha(bitmap, 100f, 49f))
        assertEquals("the back slide's edge", 255, alpha(bitmap, 100f, 43.5f))
        assertEquals("nothing outside the slides", 0, alpha(bitmap, 10f, 10f))
    }

    // ---- The pictures for `pnpm android:screens`.

    /** The three outlines phones cut icons to, as Android's own masks give them, on 100 units. */
    private val shapes: List<Pair<String, Path>> = listOf(
        "circle" to Path().apply { addCircle(50f, 50f, 50f, Path.Direction.CW) },
        "squircle" to Path().apply {
            moveTo(50f, 0f)
            cubicTo(10f, 0f, 0f, 10f, 0f, 50f)
            cubicTo(0f, 90f, 10f, 100f, 50f, 100f)
            cubicTo(90f, 100f, 100f, 90f, 100f, 50f)
            cubicTo(100f, 10f, 90f, 0f, 50f, 0f)
            close()
        },
        "rounded-square" to Path().apply { addRoundRect(RectF(0f, 0f, 100f, 100f), 8f, 8f, Path.Direction.CW) },
    )

    /** The middle 72 dp, the most a launcher shows, cut to a shape, as a launcher draws it. */
    private fun cut(layers: Bitmap, shape: Path): Bitmap {
        val shown = (72 * perDp).toInt()
        val bitmap = Bitmap.createBitmap(shown, shown, Bitmap.Config.ARGB_8888)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            shader = BitmapShader(layers, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP).apply {
                setLocalMatrix(Matrix().apply { setTranslate(-18 * perDp, -18 * perDp) })
            }
        }
        val scaled = Path(shape).apply { transform(Matrix().apply { setScale(shown / 100f, shown / 100f) }) }
        Canvas(bitmap).drawPath(scaled, paint)
        return bitmap
    }

    private fun stack(vararg layers: Bitmap): Bitmap {
        val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        for (layer in layers) canvas.drawBitmap(layer, 0f, 0f, null)
        return bitmap
    }

    private fun save(bitmap: Bitmap, file: File) {
        file.parentFile!!.mkdirs()
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test
    fun pictures() {
        val folder = System.getProperty("burfdeck.screens").orEmpty()
        assumeTrue("set by pnpm android:screens", folder.isNotEmpty())
        val out = File(folder, "launcher-icon")

        // The layers, marked as the board marks them: the 66 dp circle dashed, the 72 dp square
        // dotted.
        val layers = stack(draw(icon.background), draw(icon.foreground))
        val marked = layers.copy(Bitmap.Config.ARGB_8888, true)
        Canvas(marked).apply {
            val line = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; color = 0xCCFFFFFF.toInt(); strokeWidth = 3f }
            drawCircle(size / 2f, size / 2f, 33 * perDp, Paint(line).apply { pathEffect = DashPathEffect(floatArrayOf(16f, 10f), 0f) })
            drawRect(18 * perDp, 18 * perDp, 90 * perDp, 90 * perDp, Paint(line).apply { strokeWidth = 2f; pathEffect = DashPathEffect(floatArrayOf(2f, 6f), 0f) })
        }
        save(marked, File(out, "layers.png"))

        val cuts = shapes.map { (name, shape) -> name to cut(layers, shape) }
        // Themed icons: a light colour behind, the one-colour layer in a dark one. The colours are
        // the board's example; each phone picks its own from the wallpaper.
        val themedLayers = stack(
            Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888).apply { eraseColor(0xFFDDE1FF.toInt()) },
            draw(icon.monochrome, tint = 0xFF1C2A6B.toInt()),
        )
        val themed = "themed" to cut(themedLayers, shapes.first().second)
        for ((name, bitmap) in cuts + themed) save(bitmap, File(out, "$name.png"))

        // Everything on one sheet, on the board's dark grey.
        val gap = 48
        val shown = cuts.first().second.width
        val sheet = Bitmap.createBitmap(size + 4 * shown + 6 * gap, size + 3 * gap, Bitmap.Config.ARGB_8888)
        Canvas(sheet).apply {
            drawColor(0xFF1A181B.toInt())
            val label = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFFBDB6AE.toInt(); textSize = 26f }
            drawBitmap(marked, gap.toFloat(), gap.toFloat(), null)
            drawText("layers (108 dp)", gap.toFloat(), size + gap * 2f, label)
            (cuts + themed).forEachIndexed { i, (name, bitmap) ->
                val x = size + gap * (2 + i) + shown * i.toFloat()
                drawBitmap(bitmap, x, gap.toFloat(), null)
                drawText(name.replace('-', ' '), x, shown + gap * 2f, label)
            }
        }
        save(sheet, File(out, "sheet.png"))
    }
}
