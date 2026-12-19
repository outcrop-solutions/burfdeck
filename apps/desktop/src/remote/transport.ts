// How the phone remote's bytes travel, kept apart from what they mean.
//
// The remote's service (service.ts) reads and writes messages; a transport carries the bytes.
// On the laptop the transport is BlueZ, Linux's Bluetooth service, over D-Bus (bluez.ts). In the
// tests it is a stand-in in memory (stand-in.ts), so every message, the framing, the pointer and
// the question "Allow this phone?" are tested without a Bluetooth adapter, and the BlueZ layer,
// which only a real phone can test fully, stays thin.
//
// The shape follows what BlueZ gives a Bluetooth service, because that is the transport that
// matters. Each write arrives with the phone that wrote it and its link's MTU. But a notification,
// on State or Pictures, goes to every phone subscribed, not to one: BlueZ sends a change of a
// characteristic's value to all of them. That is why `notifyState` names no phone, and why the
// service holds every message back while a phone waits for the presenter's answer
// (docs/remote.md, "Allowing a phone").

/** A phone connected over a transport. */
export interface PhoneLink {
  /** The transport's own name for the phone: for BlueZ, its device's D-Bus path. */
  id: string;
  /** Its Bluetooth address, which allowing a phone goes by: its identity address once paired. */
  address: string;
  /** The name BlueZ has for it, such as "Pixel 10 Pro", which the presenter is asked about. */
  name: string;
  /**
   * Whether `address` is the one the phone keeps. A phone such as Android connects under a private
   * address that it changes every few minutes, and gives the laptop its lasting identity address
   * only as pairing ends; until then this is false, and the service waits before deciding anything
   * by the address, since one written down then would never be seen again.
   */
  settled: boolean;
}

/** Whether a write to Command is accepted, or refused as BlueZ's NotAuthorized (ATT error 0x08). */
export type WriteAnswer = "ok" | "not-authorized";

/** Whether the transport offers the service, or why not, as the window's status bar will say it. */
export type TransportState =
  | { bluetooth: "on" }
  | { bluetooth: "no-adapter" | "no-bluez" | "off" | "failed"; problem: string }
  /** Not offered because no deck is open, or the service is being stopped. */
  | { bluetooth: "stopped" };

/** What the transport tells the service. */
export interface TransportEvents {
  /**
   * A frame written to Command, with the link's MTU when the transport knows it. The answer decides
   * whether the phone's write succeeds; it is given at once, before the command is acted on. A
   * notification carries less than this MTU less 3 (framing.ts, notificationRoom, says how much).
   */
  command(phone: PhoneLink, frame: Uint8Array, mtu: number | undefined): WriteAnswer;
  /** A packet written to Pointer, without a response: nothing is answered. */
  pointer(phone: PhoneLink, packet: Uint8Array, mtu: number | undefined): void;
  /** A phone's link came up, before it has written anything. Not every transport can tell. */
  connected(phone: PhoneLink): void;
  /**
   * What the transport knows of a connected phone changed: most often, pairing has just ended and
   * BlueZ now knows the phone by its identity address in place of the private one it connected
   * under. The link keeps its id.
   */
  changed(phone: PhoneLink): void;
  /** A phone's link went down. */
  gone(id: string): void;
  /** Whether the service is offered changed. */
  state(state: TransportState): void;
}

/** A way to offer the remote's service, and to reach the phones connected to it. */
export interface RemoteTransport {
  /**
   * Starts offering the service and advertising it. Never throws: a laptop without Bluetooth says
   * so through `events.state`, and the rest of burfdeck carries on.
   */
  start(events: TransportEvents): Promise<void>;
  /** Stops offering it; every phone's connection to it closes. */
  stop(): Promise<void>;
  /** One frame on State, to every phone subscribed. */
  notifyState(frame: Uint8Array): void;
  /** One chunk on Pictures, to every phone subscribed; resolves once it has been handed on. */
  notifyPicture(chunk: Uint8Array): Promise<void>;
  /** Closes a phone's link: a refused phone is sent away as soon as it connects. */
  disconnect(id: string): Promise<void>;
  /** The laptop's Bluetooth name, as its advertisement gives it, for `welcome`. */
  computer(): string;
}
