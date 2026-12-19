package dev.burfdeck.remote.protocol

import java.util.UUID

/**
 * burfdeck's Bluetooth service and its four characteristics, the separate channels the service
 * is made of (docs/remote.md, "The service and what it carries").
 *
 * These never change: a phone app built today must find tomorrow's burfdeck, so a different
 * UUID would be a new version of the contract, not an edit.
 */
object RemoteService {
    /** The service itself. The phone scans for laptops advertising it. */
    val SERVICE: UUID = UUID.fromString("ee990001-43f7-4db2-b477-f5dcfef8a507")

    /** Phone to laptop: the phone's JSON messages, each frame written with a response. */
    val COMMAND: UUID = UUID.fromString("ee990002-43f7-4db2-b477-f5dcfef8a507")

    /** Laptop to phone: the laptop's JSON messages, as notifications. */
    val STATE: UUID = UUID.fromString("ee990003-43f7-4db2-b477-f5dcfef8a507")

    /** Phone to laptop: the 8-byte pointer packets, written without waiting for a response. */
    val POINTER: UUID = UUID.fromString("ee990004-43f7-4db2-b477-f5dcfef8a507")

    /** Laptop to phone: slide pictures in chunks, as notifications. */
    val PICTURES: UUID = UUID.fromString("ee990005-43f7-4db2-b477-f5dcfef8a507")

    /**
     * Bluetooth's standard descriptor for turning a characteristic's notifications on. Writing
     * to it is what "subscribing" means; it is the same number in every Bluetooth device.
     */
    val NOTIFICATIONS_DESCRIPTOR: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")

    /** The version of docs/remote.md this app speaks, sent in `hello`. */
    const val PROTOCOL = 1

    /**
     * The largest Bluetooth packet the phone asks for. Every size the app sends is worked out
     * from the one actually granted, never from this.
     */
    const val WANTED_MTU = 517

    /** The smallest packet Bluetooth allows, what the link has until a larger one is granted. */
    const val SMALLEST_MTU = 23
}
