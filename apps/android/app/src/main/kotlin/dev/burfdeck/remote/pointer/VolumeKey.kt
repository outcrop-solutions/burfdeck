package dev.burfdeck.remote.pointer

import android.view.KeyEvent

/**
 * Hands a key from the phone's side keys to [hold], for drawing with volume up (issue 261). Returns
 * true when the event is used up, so Android does not also change the volume; MainActivity asks
 * this before passing any key on.
 *
 * Only volume up draws. Volume down is never taken, so the presenter can always turn the sound
 * down, pointer on or off. Volume up is taken only while the pointer is on (PenHold.keyDown says
 * so), together with its repeats and its key up: taking the press but not the rest would let the
 * volume climb while the key is held, or leave Android seeing a key come up that never went down.
 *
 * Android gives an app its keys only while it is on the screen, so nothing is caught with the
 * screen off or another app in front.
 */
fun volumeKeyDraws(event: KeyEvent, hold: PenHold): Boolean {
    if (event.keyCode != KeyEvent.KEYCODE_VOLUME_UP) return false
    return when (event.action) {
        KeyEvent.ACTION_DOWN -> if (event.repeatCount == 0) hold.keyDown() else hold.keyRepeat()
        KeyEvent.ACTION_UP -> hold.keyUp()
        else -> false
    }
}
