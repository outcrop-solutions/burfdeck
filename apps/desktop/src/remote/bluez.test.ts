// The BlueZ layer. What can be checked without a phone: that BlueZ accepts burfdeck's service and
// its advertisement, on a computer that has a Bluetooth adapter turned on (skipped otherwise, as on
// GitHub's machines), that a computer without BlueZ is reported as such rather than failing, and,
// against a stand-in bus that says what BlueZ 5.88 says, that a phone pairing for the first time is
// followed from the private address it connected under to its identity address. Pairing, writes and
// notifications with a real phone are checked by hand (issue 230).
import { EventEmitter } from "node:events";
import dbus, { type Message as BusMessage, type MessageBus } from "dbus-next";
import { describe, expect, it } from "vitest";
import { addressSettled, adapterPresent, BluezTransport, stateOfError } from "./bluez.js";
import { COMMAND_UUID } from "./contract.js";
import type { PhoneLink, TransportEvents, TransportState } from "./transport.js";

const { Variant, DBusError } = dbus;
type Variant = InstanceType<typeof Variant>;

/** Events that only note the transport's state. */
function watching(): { events: TransportEvents; states: TransportState[]; until: (bluetooth: TransportState["bluetooth"]) => Promise<void> } {
  const states: TransportState[] = [];
  const waiting: (() => void)[] = [];
  const events: TransportEvents = {
    command: () => "not-authorized",
    pointer: () => undefined,
    connected: () => undefined,
    changed: () => undefined,
    gone: () => undefined,
    state: (state) => {
      states.push(state);
      for (const wake of waiting.splice(0)) wake();
    },
  };
  const until = async (bluetooth: TransportState["bluetooth"]): Promise<void> => {
    const deadline = Date.now() + 10_000;
    while (states.at(-1)?.bluetooth !== bluetooth) {
      if (Date.now() > deadline) throw new Error(`The transport never said "${bluetooth}": ${JSON.stringify(states)}`);
      await new Promise<void>((wake) => {
        waiting.push(wake);
        setTimeout(wake, 100);
      });
    }
  };
  return { events, states, until };
}

const hasAdapter = await adapterPresent();

describe("BluezTransport", () => {
  it.skipIf(!hasAdapter)("registers the service and its advertisement with BlueZ, and takes them away again", async () => {
    const transport = new BluezTransport();
    const { events, until } = watching();
    await transport.start(events);
    await until("on");
    expect(transport.computer()).not.toBe("");
    await transport.stop();
    await until("stopped");
  }, 30_000);

  it("says BlueZ cannot be reached, rather than failing, when there is no system bus", async () => {
    const transport = new BluezTransport({ // dbus-next opens a bus at a given address only through sessionBus; it is the same kind of
    // connection, to a socket that is not there.
    bus: () => dbus.sessionBus({ busAddress: "unix:path=/nonexistent/burfdeck-test-bus" }), retry: 60_000 });
    const { events, states, until } = watching();
    await transport.start(events);
    await until("no-bluez");
    expect(states.at(-1)).toMatchObject({ bluetooth: "no-bluez" });
    await transport.stop();
  }, 30_000);
});

describe("stateOfError", () => {
  it("tells BlueZ not running from BlueZ refusing the service", () => {
    expect(stateOfError(new dbus.DBusError("org.freedesktop.DBus.Error.ServiceUnknown", "The name org.bluez was not provided"))).toMatchObject({ bluetooth: "no-bluez" });
    expect(stateOfError(new dbus.DBusError("org.bluez.Error.NotPermitted", "Maximum advertisements reached"))).toEqual({
      bluetooth: "failed",
      problem: "Bluetooth would not offer the phone remote: Maximum advertisements reached",
    });
  });
});

describe("addressSettled", () => {
  it("waits only for a random address of the kind that changes, and not once the phone is paired", () => {
    // Resolvable private: random, two highest bits 01 (0x40 to 0x7F).
    expect(addressSettled("4C:CB:AD:B4:36:DD", "random", false)).toBe(false);
    expect(addressSettled("4C:CB:AD:B4:36:DD", "random", true)).toBe(true);
    // A public address that happens to start the same way never changes.
    expect(addressSettled("4C:CB:AD:B4:36:DD", "public", false)).toBe(true);
    // A static random address (11) does not change either.
    expect(addressSettled("C4:CB:AD:B4:36:DD", "random", false)).toBe(true);
    expect(addressSettled("04:C8:B0:D4:33:87", "public", false)).toBe(true);
  });
});

const ADAPTER = "/org/bluez/hci0";

/**
 * The system bus with BlueZ on it, as far as BluezTransport uses one: an adapter turned on, the
 * devices a test describes, and the signals BlueZ sends when they change.
 */
class StandInBus extends EventEmitter {
  readonly exported = new Map<string, unknown>();
  /** Each device's Device1 properties, by its D-Bus path. */
  readonly devices = new Map<string, Record<string, Variant>>();
  readonly disconnected: string[] = [];

  call(message: BusMessage): Promise<BusMessage | null> {
    const reply = (body: unknown[]): Promise<BusMessage> => Promise.resolve({ body } as unknown as BusMessage);
    switch (message.member) {
      case "GetManagedObjects":
        return reply([
          {
            [ADAPTER]: {
              "org.bluez.Adapter1": { Powered: new Variant("b", true), Alias: new Variant("s", "jp-laptop") },
              "org.bluez.GattManager1": {},
              "org.bluez.LEAdvertisingManager1": {},
            },
          },
        ]);
      case "GetAll": {
        const device = message.path === undefined ? undefined : this.devices.get(message.path);
        return device === undefined ? Promise.reject(new DBusError("org.freedesktop.DBus.Error.UnknownObject", "No such device.")) : reply([{ ...device }]);
      }
      case "Disconnect":
        if (message.path !== undefined) this.disconnected.push(message.path);
        return reply([]);
      default:
        return reply([]);
    }
  }

  export(path: string, iface: unknown): void {
    this.exported.set(path, iface);
  }

  disconnect(): void {
    this.removeAllListeners("message");
  }

  /** BlueZ says some of a device's properties changed, keeping them for the next GetAll. */
  change(path: string, properties: Record<string, Variant>): void {
    this.devices.set(path, { ...this.devices.get(path), ...properties });
    this.emit("message", { path, interface: "org.freedesktop.DBus.Properties", member: "PropertiesChanged", body: ["org.bluez.Device1", properties, []] });
  }

  /** A phone writes to Command through the device at `path`, as BlueZ passes it on. */
  async write(path: string, bytes: number[]): Promise<void> {
    const command = [...this.exported.values()].find((each) => (each as { UUID?: string }).UUID === COMMAND_UUID) as {
      WriteValue(value: Buffer, options: Record<string, Variant>): Promise<void>;
    };
    await command.WriteValue(Buffer.from(bytes), { device: new Variant("o", path), mtu: new Variant("q", 517) });
  }
}

/** Lets the transport's look-ups and the changes queued after them run. */
const flush = async (): Promise<void> => {
  for (let index = 0; index < 10; index++) await new Promise((done) => setImmediate(done));
};

describe("BluezTransport, with a phone pairing for the first time", () => {
  it("follows the device's address from the private one the phone connected under to its identity address, on the same link", async () => {
    const PRIVATE = "4C:CB:AD:B4:36:DD";
    const IDENTITY = "04:C8:B0:D4:33:87";
    const path = `${ADAPTER}/dev_4C_CB_AD_B4_36_DD`;
    const bus = new StandInBus();
    bus.devices.set(path, { Address: new Variant("s", PRIVATE), AddressType: new Variant("s", "random"), Paired: new Variant("b", false), Alias: new Variant("s", "Pixel 10 Pro") });
    const transport = new BluezTransport({ bus: () => bus as unknown as MessageBus });
    const { events, until } = watching();
    const connected: PhoneLink[] = [];
    const changed: PhoneLink[] = [];
    const wrote: PhoneLink[] = [];
    const gone: string[] = [];
    events.connected = (link) => connected.push(link);
    events.changed = (link) => changed.push(link);
    events.command = (link) => {
      wrote.push(link);
      return "ok";
    };
    events.gone = (id) => gone.push(id);
    await transport.start(events);
    await until("on");

    bus.change(path, { Connected: new Variant("b", true) });
    await flush();
    expect(connected).toEqual([{ id: path, address: PRIVATE, name: "Pixel 10 Pro", settled: false }]);

    // Pairing ends. BlueZ 5.88 changes the same object's Address and AddressType to the identity
    // address (device_update_addr), and only then says Paired.
    bus.change(path, { Address: new Variant("s", IDENTITY) });
    bus.change(path, { AddressType: new Variant("s", "public") });
    bus.change(path, { Paired: new Variant("b", true) });
    await flush();
    const paired = { id: path, address: IDENTITY, name: "Pixel 10 Pro", settled: true };
    expect(changed.at(-1)).toEqual(paired);
    // Its writes now carry the identity address, not the one read when it connected.
    await bus.write(path, [1]);
    expect(wrote.at(-1)).toEqual(paired);

    // A second object of the same phone, one BlueZ already had at the identity address, may be
    // named for later writes: it is the same link, not a new phone.
    const second = `${ADAPTER}/dev_04_C8_B0_D4_33_87`;
    bus.devices.set(second, { Address: new Variant("s", IDENTITY), AddressType: new Variant("s", "public"), Paired: new Variant("b", true), Alias: new Variant("s", "Pixel 10 Pro") });
    await bus.write(second, [2]);
    expect(wrote.at(-1)).toEqual(paired);
    await transport.disconnect(path);
    expect(bus.disconnected).toEqual([path, second]);

    // The link going down on either is the phone gone.
    bus.change(second, { Connected: new Variant("b", false) });
    expect(gone).toEqual([path]);
    await transport.stop();
  });
});
