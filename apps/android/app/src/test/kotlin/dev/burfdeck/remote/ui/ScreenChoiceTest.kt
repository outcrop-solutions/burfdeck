package dev.burfdeck.remote.ui

import dev.burfdeck.remote.session.Access
import dev.burfdeck.remote.session.LinkPhase
import dev.burfdeck.remote.session.RemoteState
import org.junit.Assert.assertEquals
import org.junit.Test

class ScreenChoiceTest {
    private val laptop = Lectures.laptop
    private val fresh = RemoteState()

    @Test
    fun beforeALectureEachLinkPhaseHasItsScreen() {
        assertEquals(Screen.Stopped(Screen.Why.NotLooking), screenFor(fresh))
        assertEquals(Screen.Looking, screenFor(fresh.copy(link = LinkPhase.Looking)))
        assertEquals(Screen.Choosing(listOf(laptop)), screenFor(fresh.copy(link = LinkPhase.Choosing(listOf(laptop)))))
        assertEquals(Screen.Connecting(laptop), screenFor(fresh.copy(link = LinkPhase.Connecting(laptop))))
        assertEquals(Screen.Approval(laptop, 1), screenFor(fresh.copy(link = LinkPhase.Pairing(laptop))))
        assertEquals(Screen.Connecting(laptop), screenFor(fresh.copy(link = LinkPhase.Connected(laptop, 517), access = Access.Waiting)))
        assertEquals(Screen.Approval(laptop, 2), screenFor(fresh.copy(link = LinkPhase.Connected(laptop, 517), access = Access.Asking)))
        assertEquals(Screen.Connecting(laptop), screenFor(fresh.copy(link = LinkPhase.Reconnecting(laptop, 1, 1000))))
    }

    @Test
    fun theReasonsThePhoneStopped() {
        assertEquals(Screen.Stopped(Screen.Why.BluetoothOff), screenFor(fresh.copy(link = LinkPhase.Unavailable(LinkPhase.Unavailable.Why.BLUETOOTH_OFF))))
        assertEquals(Screen.Stopped(Screen.Why.NoPermission), screenFor(fresh.copy(link = LinkPhase.Unavailable(LinkPhase.Unavailable.Why.NO_PERMISSION))))
        assertEquals(Screen.Stopped(Screen.Why.NoBluetooth), screenFor(fresh.copy(link = LinkPhase.Unavailable(LinkPhase.Unavailable.Why.NO_BLUETOOTH))))
        assertEquals(Screen.Stopped(Screen.Why.Failed("No laptop")), screenFor(fresh.copy(link = LinkPhase.Failed("No laptop"))))
        // Bluetooth went off on the way to a laptop, before any lecture reached the phone: there is
        // nothing to keep on show, and "Connecting" would be untrue.
        assertEquals(Screen.Stopped(Screen.Why.BluetoothOff), screenFor(fresh.copy(link = LinkPhase.WaitingForBluetooth(laptop))))
    }

    @Test
    fun aRefusalOrAnUpdateOutlastsTheConnection() {
        // The link stops on these answers; the screen goes on saying why, not "not looking".
        assertEquals(Screen.Stopped(Screen.Why.Refused), screenFor(fresh.copy(access = Access.Refused)))
        assertEquals(Screen.Stopped(Screen.Why.UpdatePhone), screenFor(fresh.copy(access = Access.UpdatePhone(2))))
        assertEquals(Screen.Stopped(Screen.Why.UpdateBurfdeck), screenFor(fresh.copy(link = LinkPhase.Connected(laptop, 517), access = Access.UpdateBurfdeck(1))))
    }

    @Test
    fun welcomedTheLectureShowsAsItIs() {
        assertEquals(Screen.Lecture(Screen.View.READY, catchingUp = false), screenFor(Lectures.ready))
        assertEquals(Screen.Lecture(Screen.View.PRESENTING, catchingUp = false), screenFor(Lectures.presentingState))
        assertEquals(Screen.Lecture(Screen.View.DEMO, catchingUp = false), screenFor(Lectures.demoState))
    }

    @Test
    fun aDroppedConnectionKeepsTheLectureOnShowWhileItIsMadeAgain() {
        assertEquals(Screen.Lecture(Screen.View.PRESENTING, catchingUp = true), screenFor(Lectures.reconnecting))
        // Every step of getting back in, up to the welcome.
        for (link in listOf(LinkPhase.Looking, LinkPhase.Connecting(laptop), LinkPhase.Connected(laptop, 517))) {
            assertEquals(Screen.Lecture(Screen.View.PRESENTING, catchingUp = true), screenFor(Lectures.reconnecting.copy(link = link, access = Access.Waiting)))
        }
        // Bluetooth off on the phone keeps the lecture on show too; the banner says why.
        assertEquals(Screen.Lecture(Screen.View.PRESENTING, catchingUp = true), screenFor(Lectures.bluetoothOff))
        // But a failure says so, rather than leaving the lecture on show as if it might come back.
        assertEquals(Screen.Stopped(Screen.Why.Failed("gone")), screenFor(Lectures.reconnecting.copy(link = LinkPhase.Failed("gone"))))
    }
}
