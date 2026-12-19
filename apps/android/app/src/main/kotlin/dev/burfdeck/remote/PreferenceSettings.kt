package dev.burfdeck.remote

import android.content.Context
import dev.burfdeck.remote.protocol.PointerColour
import dev.burfdeck.remote.protocol.PointerStyle
import dev.burfdeck.remote.session.RemoteSettings
import java.security.SecureRandom

/**
 * What the phone keeps between lectures, in Android's preferences for the app: the phone's id and
 * the pointer's look. Both stay on the phone; burfdeck keeps the pointer's look only while it is
 * open, and never in a file of the deck.
 */
class PreferenceSettings(context: Context) : RemoteSettings {
    private val prefs = context.getSharedPreferences("burfdeck-remote", Context.MODE_PRIVATE)

    /**
     * Made at random the first time the app runs, and kept until it is uninstalled. It only tells
     * this phone's `access` and `welcome` messages apart from another phone's, since burfdeck sends
     * every message to every phone; burfdeck allows a phone by its Bluetooth address, never by
     * this, so it need not be secret.
     */
    override val phoneId: String = prefs.getString(PHONE, null) ?: run {
        val bytes = ByteArray(8).also { SecureRandom().nextBytes(it) }
        val id = bytes.joinToString("") { "%02x".format(it) }
        prefs.edit().putString(PHONE, id).apply()
        id
    }

    override var pointerStyle: PointerStyle?
        get() {
            val colour = PointerColour.fromWire(prefs.getString(COLOUR, null)) ?: return null
            return PointerStyle.of(prefs.getFloat(SIZE, 0.5f).toDouble(), prefs.getInt(TRAIL, 500), colour)
        }
        set(value) {
            val edit = prefs.edit()
            if (value == null) {
                edit.remove(SIZE).remove(TRAIL).remove(COLOUR)
            } else {
                edit.putFloat(SIZE, value.size.toFloat()).putInt(TRAIL, value.trail).putString(COLOUR, value.colour.wire)
            }
            edit.apply()
        }

    private companion object {
        const val PHONE = "phone"
        const val SIZE = "pointer-size"
        const val TRAIL = "pointer-trail"
        const val COLOUR = "pointer-colour"
    }
}
