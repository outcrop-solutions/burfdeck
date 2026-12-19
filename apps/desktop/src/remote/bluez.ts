// The phone remote over Bluetooth Low Energy, through BlueZ, Linux's Bluetooth service, which a
// program reaches over D-Bus, the system's message bus (docs/remote.md, "The service and what it
// carries"). This is the transport the remote's service uses on the laptop (transport.ts); it only
// carries bytes, and everything they mean is in service.ts, which is tested without Bluetooth.
//
// How a program offers a Bluetooth service through BlueZ: it puts objects of its own on the bus (the
// service, its four characteristics, and an advertisement), each a D-Bus interface BlueZ knows, and
// asks the adapter to take them (`GattManager1.RegisterApplication`, `LEAdvertisingManager1.
// RegisterAdvertisement`). BlueZ then calls the characteristics' WriteValue when a phone writes, and
// turns a change of a characteristic's Value into a notification to every phone subscribed. An
// ordinary user may do all of this, with no setup: the research check (issue 227) did it on BlueZ
// 5.88.
//
// dbus-next, plain JavaScript, talks D-Bus, so nothing is compiled into the AppImage. Its one
// compiled add-on, usocket, is not installed (pnpm-workspace.yaml); without it dbus-next uses Node's
// own sockets, and cannot pass open files over the bus, which burfdeck never needs (service.ts, "One
// channel for every phone", says what that rules out).
//
// A laptop with no Bluetooth must still run burfdeck. Every failure becomes a state (no adapter,
// BlueZ not running, Bluetooth turned off, or BlueZ refusing the service) for the status bar, and
// is tried again every few seconds, so turning Bluetooth on, or starting BlueZ, brings the remote
// back without restarting burfdeck.
import dbus, { type Message as BusMessage, type MessageBus } from "dbus-next";
import { COMMAND_UUID, PICTURES_UUID, POINTER_UUID, SERVICE_UUID, STATE_UUID } from "./contract.js";
import type { PhoneLink, RemoteTransport, TransportEvents, TransportState } from "./transport.js";

const { Interface } = dbus.interface;
const { Variant, Message, DBusError } = dbus;
type Variant = InstanceType<typeof Variant>;

/** Where burfdeck's objects sit on the bus. */
const APP = "/dev/burfdeck/remote";
const SERVICE_PATH = `${APP}/service0`;
const ADVERT_PATH = `${APP}/advert0`;

/** How long to wait between attempts while the remote cannot be offered. */
const RETRY = 5000;
/** How long any one call to BlueZ may take before it is taken as not answering. */
const CALL_TIMEOUT = 5000;

/** A D-Bus call's promise, given up on after CALL_TIMEOUT: a bus that never answers must not hang burfdeck's start. */
function inTime<T>(call: Promise<T>, what: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`BlueZ did not answer ${what} within ${CALL_TIMEOUT / 1000} seconds.`)), CALL_TIMEOUT);
    call.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/** One of the service's characteristics, as BlueZ sees it (org.bluez.GattCharacteristic1). */
class Characteristic extends Interface {
  UUID: string;
  Service = SERVICE_PATH;
  Flags: string[];
  Value: Buffer = Buffer.alloc(0);
  Notifying = false;

  constructor(
    readonly path: string,
    uuid: string,
    flags: string[],
    /** A phone wrote to it: the bytes, and the options BlueZ passes (the device, its MTU, the link). */
    private readonly written?: (value: Buffer, options: Record<string, Variant>) => Promise<void>,
  ) {
    super("org.bluez.GattCharacteristic1");
    this.UUID = uuid;
    this.Flags = flags;
  }

  ReadValue(): Buffer {
    return this.Value;
  }

  async WriteValue(value: Buffer, options: Record<string, Variant>): Promise<void> {
    await this.written?.(value, options);
  }

  StartNotify(): void {
    this.Notifying = true;
  }

  StopNotify(): void {
    this.Notifying = false;
  }

  /** Sends bytes to every phone subscribed: BlueZ turns a change of Value into a notification. */
  notify(bytes: Uint8Array): void {
    if (!this.Notifying) return;
    this.Value = Buffer.from(bytes);
    Interface.emitPropertiesChanged(this, { Value: this.Value }, []);
  }

  /** How it is listed to BlueZ, in GetManagedObjects. */
  managed(): Record<string, Record<string, Variant>> {
    return { "org.bluez.GattCharacteristic1": { UUID: new Variant("s", this.UUID), Service: new Variant("o", SERVICE_PATH), Flags: new Variant("as", this.Flags) } };
  }
}
Characteristic.configureMembers({
  properties: {
    UUID: { signature: "s", access: "read" },
    Service: { signature: "o", access: "read" },
    Flags: { signature: "as", access: "read" },
    Value: { signature: "ay", access: "read" },
    Notifying: { signature: "b", access: "read" },
  },
  methods: {
    ReadValue: { inSignature: "a{sv}", outSignature: "ay" },
    WriteValue: { inSignature: "aya{sv}", outSignature: "" },
    StartNotify: {},
    StopNotify: {},
  },
});

class Service extends Interface {
  UUID = SERVICE_UUID;
  Primary = true;
  constructor() {
    super("org.bluez.GattService1");
  }
}
Service.configureMembers({ properties: { UUID: { signature: "s", access: "read" }, Primary: { signature: "b", access: "read" } } });

/**
 * The advertisement: the service's UUID, so a phone scanning for it finds the laptop, and the
 * laptop's Bluetooth name, so a phone near two laptops running burfdeck lists both by name. The
 * UUID alone takes 18 of an advertisement's 31 bytes; BlueZ puts the name where it fits.
 */
class Advertisement extends Interface {
  Type = "peripheral";
  ServiceUUIDs = [SERVICE_UUID];
  Includes = ["local-name"];
  constructor(private readonly released: () => void) {
    super("org.bluez.LEAdvertisement1");
  }
  Release(): void {
    this.released();
  }
}
Advertisement.configureMembers({
  properties: { Type: { signature: "s", access: "read" }, ServiceUUIDs: { signature: "as", access: "read" }, Includes: { signature: "as", access: "read" } },
  methods: { Release: {} },
});

/** BlueZ asks for the whole service, every object and its properties, in one call. */
class ObjectManager extends Interface {
  constructor(private readonly characteristics: Characteristic[]) {
    super("org.freedesktop.DBus.ObjectManager");
  }
  GetManagedObjects(): Record<string, Record<string, Record<string, Variant>>> {
    const objects: Record<string, Record<string, Record<string, Variant>>> = {
      [SERVICE_PATH]: { "org.bluez.GattService1": { UUID: new Variant("s", SERVICE_UUID), Primary: new Variant("b", true) } },
    };
    for (const each of this.characteristics) objects[each.path] = each.managed();
    return objects;
  }
}
ObjectManager.configureMembers({ methods: { GetManagedObjects: { inSignature: "", outSignature: "a{oa{sa{sv}}}" } } });

/** A property's text, when it is text. */
const text = (property: Variant | undefined): string | undefined => (typeof property?.value === "string" ? property.value : undefined);

/** Addresses compared as BlueZ may write them: upper or lower case. */
const sameAddress = (a: string, b: string): boolean => a.toUpperCase() === b.toUpperCase();

/**
 * Whether a phone's address is the one it keeps, from its Device1 properties.
 *
 * A phone that guards its privacy, as Android does, connects under a "resolvable private" address,
 * a random one it changes every few minutes, and tells the laptop its lasting identity address
 * only during pairing, together with the key that lets the laptop recognise its later private
 * addresses. BlueZ 5.88 then changes the same device object's Address and AddressType to the
 * identity address, at the same D-Bus path (`device_update_addr` in its src/device.c, called from
 * `new_irk_callback` in src/adapter.c). Linux hands BlueZ that key before the one whose arrival
 * marks the pairing done (`smp_notify_keys` in the kernel's net/bluetooth/smp.c), so Paired turns
 * true only after the address has changed.
 *
 * So an address is settled when it is public, or a random address of a kind that does not change,
 * or once the phone is paired, whatever its address then is (a phone paired without giving its
 * identity has nothing better to offer). Only a random address whose two highest bits are 01 is
 * a resolvable private one. A real Pixel showed why this matters: burfdeck wrote down the private
 * address it connected under, and asked about the phone again the next time.
 */
export function addressSettled(address: string, type: string | undefined, paired: boolean): boolean {
  if (paired || type !== "random") return true;
  const first = Number.parseInt(address.slice(0, 2), 16);
  return Number.isNaN(first) || (first & 0xc0) !== 0x40;
}

/** A phone's device as BlueZ last described it. */
interface Device {
  address: string;
  /** "public" or "random", as BlueZ's AddressType says. */
  type: string | undefined;
  paired: boolean;
  name: string;
}

/** A D-Bus error's name, such as "org.freedesktop.DBus.Error.ServiceUnknown", when it is one. */
const errorName = (error: unknown): string | undefined => (error instanceof DBusError ? error.type : undefined);
const said = (error: unknown): string => (error instanceof DBusError ? error.text : error instanceof Error ? error.message : String(error));

/** Why the service could not be offered, from what failed. */
export function stateOfError(error: unknown): TransportState {
  const name = errorName(error);
  if (name === "org.freedesktop.DBus.Error.ServiceUnknown" || name === "org.freedesktop.DBus.Error.NameHasNoOwner") {
    return { bluetooth: "no-bluez", problem: "Bluetooth is not running on this computer (BlueZ, Linux's Bluetooth service, is not started), so no phone can connect." };
  }
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code === "ENOENT" || code === "ECONNREFUSED") {
    return { bluetooth: "no-bluez", problem: "This computer's system message bus (D-Bus) could not be reached, so Bluetooth cannot be used and no phone can connect." };
  }
  return { bluetooth: "failed", problem: `Bluetooth would not offer the phone remote: ${said(error)}` };
}

export interface BluezOptions {
  /** Opens the system bus; dbus-next's own unless given. */
  bus?: () => MessageBus;
  /** How long to wait between attempts while the remote cannot be offered; 5 seconds unless given. */
  retry?: number;
}

/** The phone remote's transport through BlueZ. */
export class BluezTransport implements RemoteTransport {
  private events: TransportEvents | undefined;
  private bus: MessageBus | undefined;
  private adapter: string | undefined;
  private name = "";
  private running = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private attempting: Promise<void> | undefined;
  /**
   * Each device path a phone has connected or written through, to the id of the phone's link: the
   * path it was first known by. Looked up once; what BlueZ says of the device later is applied in
   * order after the look-up (deviceChanged).
   */
  private readonly paths = new Map<string, Promise<string | undefined>>();
  /** Each phone's device as BlueZ last described it, by its link's id. */
  private readonly known = new Map<string, Device>();
  /** Device paths that turned out to be a phone already known under another path, to that phone's id. */
  private readonly aliases = new Map<string, string>();
  private readonly characteristics: { command: Characteristic; state: Characteristic; pointer: Characteristic; pictures: Characteristic };
  private lastState = "";

  constructor(private readonly options: BluezOptions = {}) {
    const path = (index: number): string => `${SERVICE_PATH}/char${index}`;
    // The flags make BlueZ itself refuse a phone that is not paired with the laptop over an
    // encrypted link whose pairing the person confirmed (a six-digit number on both screens), so
    // a stranger's phone cannot even ask. burfdeck's own question comes on top (service.ts).
    this.characteristics = {
      command: new Characteristic(path(0), COMMAND_UUID, ["write", "encrypt-authenticated-write"], (value, options) => this.commandWritten(value, options)),
      state: new Characteristic(path(1), STATE_UUID, ["notify", "encrypt-authenticated-notify"]),
      pointer: new Characteristic(path(2), POINTER_UUID, ["write-without-response", "encrypt-authenticated-write"], (value, options) => this.pointerWritten(value, options)),
      pictures: new Characteristic(path(3), PICTURES_UUID, ["notify", "encrypt-authenticated-notify"]),
    };
  }

  async start(events: TransportEvents): Promise<void> {
    this.events = events;
    this.running = true;
    await this.attempt();
  }

  async stop(): Promise<void> {
    this.running = false;
    clearTimeout(this.timer);
    this.timer = undefined;
    await this.attempting;
    // Every phone known is sent away: taking the service off the bus alone would leave their links
    // up, with nothing on the other end.
    const paths = [...this.paths.keys()];
    await Promise.all(paths.map((path) => this.disconnect(path)));
    await this.teardown();
    this.report({ bluetooth: "stopped" });
  }

  notifyState(frame: Uint8Array): void {
    this.characteristics.state.notify(frame);
  }

  /**
   * A notification is a D-Bus signal, sent without an answer, so there is no moment when BlueZ says
   * it has taken it. Resolving after the event loop has had a turn lets the bus write it out before
   * the next is made; the phones' acknowledgements (picture-sender.ts) are what keep the radio from
   * being flooded.
   */
  notifyPicture(chunk: Uint8Array): Promise<void> {
    this.characteristics.pictures.notify(chunk);
    return new Promise((done) => setImmediate(done));
  }

  async disconnect(id: string): Promise<void> {
    const bus = this.bus;
    if (bus === undefined) return;
    // The link may be held by another device object of the same phone (see device()): each is
    // asked, and the ones not connected simply say so.
    const paths = [id, ...[...this.aliases].flatMap(([path, of]) => (of === id ? [path] : []))];
    await Promise.all(
      paths.map((path) => inTime(bus.call(new Message({ destination: "org.bluez", path, interface: "org.bluez.Device1", member: "Disconnect" })), "a disconnect").catch(() => undefined)),
    );
  }

  computer(): string {
    return this.name;
  }

  // ── Offering the service ───────────────────────────────────────────────────────────────────────

  private attempt(): Promise<void> {
    this.attempting ??= this.offer().finally(() => {
      this.attempting = undefined;
    });
    return this.attempting;
  }

  private async offer(): Promise<void> {
    if (!this.running) return;
    await this.teardown();
    let bus: MessageBus;
    try {
      bus = (this.options.bus ?? (() => dbus.systemBus()))();
    } catch (error) {
      this.failed(stateOfError(error));
      return;
    }
    this.bus = bus;
    bus.on("error", (error: unknown) => {
      if (this.bus !== bus) return;
      this.failed(stateOfError(error));
    });
    bus.on("message", (message: BusMessage) => this.signal(message));
    try {
      const objects = await inTime(this.call<Record<string, Record<string, Record<string, Variant>>>>("/", "org.freedesktop.DBus.ObjectManager", "GetManagedObjects"), "a list of its adapters");
      const found = Object.entries(objects).find(([, interfaces]) => interfaces["org.bluez.GattManager1"] !== undefined && interfaces["org.bluez.LEAdvertisingManager1"] !== undefined);
      if (found === undefined) {
        this.failed({ bluetooth: "no-adapter", problem: "This computer has no Bluetooth adapter that can offer the phone remote." });
        return;
      }
      const [adapter, interfaces] = found;
      this.adapter = adapter;
      const properties = interfaces["org.bluez.Adapter1"] ?? {};
      this.name = text(properties.Alias) ?? text(properties.Name) ?? "";
      // Told when Bluetooth is turned off or on, and when BlueZ stops or starts.
      await this.match("type='signal',sender='org.bluez',interface='org.freedesktop.DBus.Properties',member='PropertiesChanged'");
      await this.match("type='signal',sender='org.freedesktop.DBus',interface='org.freedesktop.DBus',member='NameOwnerChanged',arg0='org.bluez'");
      if (properties.Powered?.value !== true) {
        this.failed({ bluetooth: "off", problem: "Bluetooth is turned off, so no phone can connect. Turn it on in the desktop's settings." });
        return;
      }
      const all = Object.values(this.characteristics);
      bus.export(APP, new ObjectManager(all));
      bus.export(SERVICE_PATH, new Service());
      for (const each of all) bus.export(each.path, each);
      bus.export(ADVERT_PATH, new Advertisement(() => undefined));
      await inTime(this.call(adapter, "org.bluez.GattManager1", "RegisterApplication", "oa{sv}", [APP, {}]), "the service");
      await inTime(this.call(adapter, "org.bluez.LEAdvertisingManager1", "RegisterAdvertisement", "oa{sv}", [ADVERT_PATH, {}]), "the advertisement");
      if (!this.running) {
        await this.teardown();
        return;
      }
      this.report({ bluetooth: "on" });
    } catch (error) {
      // The bus may already have failed and been let go (its own error said why first): a call
      // that then times out says nothing new.
      if (this.bus === bus) this.failed(stateOfError(error));
    }
  }

  /** Says why the service is not offered, and tries again in a while. */
  private failed(state: TransportState): void {
    this.report(state);
    void this.teardown();
    if (!this.running) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.attempt();
    }, this.options.retry ?? RETRY);
  }

  /** Takes everything off the bus, and closes it. */
  private async teardown(): Promise<void> {
    const bus = this.bus;
    if (bus === undefined) return;
    this.bus = undefined;
    const adapter = this.adapter;
    if (adapter !== undefined) {
      const call = (member: string, path: string): Promise<unknown> =>
        inTime(bus.call(new Message({ destination: "org.bluez", path: adapter, interface: member.split(".").slice(0, -1).join("."), member: member.split(".").at(-1) ?? "", signature: "o", body: [path] })), "letting go").catch(() => undefined);
      await call("org.bluez.LEAdvertisingManager1.UnregisterAdvertisement", ADVERT_PATH);
      await call("org.bluez.GattManager1.UnregisterApplication", APP);
    }
    for (const each of Object.values(this.characteristics)) each.Notifying = false;
    this.paths.clear();
    this.known.clear();
    this.aliases.clear();
    bus.disconnect();
  }

  private report(state: TransportState): void {
    const text = JSON.stringify(state);
    if (text === this.lastState) return;
    this.lastState = text;
    this.events?.state(state);
  }

  private async call<T>(path: string, iface: string, member: string, signature = "", body: unknown[] = []): Promise<T> {
    const bus = this.bus;
    if (bus === undefined) throw new Error("Not connected to the system bus.");
    const reply = await bus.call(new Message({ destination: "org.bluez", path, interface: iface, member, signature, body }));
    return reply?.body[0] as T;
  }

  private async match(rule: string): Promise<void> {
    const bus = this.bus;
    if (bus === undefined) return;
    await inTime(bus.call(new Message({ destination: "org.freedesktop.DBus", path: "/org/freedesktop/DBus", interface: "org.freedesktop.DBus", member: "AddMatch", signature: "s", body: [rule] })), "a match rule");
  }

  /** Signals from BlueZ: a phone connected or left, Bluetooth turned on or off, BlueZ stopped. */
  private signal(message: BusMessage): void {
    if (message.interface === "org.freedesktop.DBus" && message.member === "NameOwnerChanged" && message.body[0] === "org.bluez") {
      // BlueZ stopped (no new owner) or started again: offer the service afresh either way.
      if (message.body[2] === "") this.failed({ bluetooth: "no-bluez", problem: "Bluetooth stopped running on this computer (BlueZ, Linux's Bluetooth service), so no phone can connect." });
      else void this.attempt();
      return;
    }
    if (message.interface !== "org.freedesktop.DBus.Properties" || message.member !== "PropertiesChanged") return;
    const [iface, changed] = message.body as [string, Record<string, Variant>];
    if (iface === "org.bluez.Adapter1" && message.path === this.adapter && changed.Powered !== undefined) {
      if (changed.Powered.value === true) void this.attempt();
      else this.failed({ bluetooth: "off", problem: "Bluetooth is turned off, so no phone can connect. Turn it on in the desktop's settings." });
      return;
    }
    if (iface === "org.bluez.Device1" && this.adapter !== undefined && message.path.startsWith(`${this.adapter}/`)) {
      const path = message.path;
      if (changed.Connected?.value === true) {
        void this.device(path).then((link) => {
          if (link !== undefined) this.events?.connected(link);
        });
      } else if (changed.Connected?.value === false) {
        this.lost(path);
        return;
      }
      if (changed.Address !== undefined || changed.AddressType !== undefined || changed.Paired !== undefined || changed.Alias !== undefined) this.deviceChanged(path, changed);
    }
  }

  /**
   * BlueZ changed what it says of a phone's device: as pairing ends, its address becomes the
   * phone's identity address, and it becomes paired (addressSettled says why, and in what order).
   * The link keeps its id, and the service is told, so the address it goes by is the lasting one.
   * Before this was watched, burfdeck kept the address it read when the phone connected, and wrote
   * down the private one, which the phone never used again.
   */
  private deviceChanged(path: string, changed: Record<string, Variant>): void {
    const lookup = this.paths.get(path);
    // A device no phone has connected or written through: it is read afresh if one does.
    if (lookup === undefined) return;
    // Applied after the first look at the device, in the order BlueZ said them, so a change that
    // came while it was being looked up is not lost, nor applied before what it replaces.
    const applied = lookup.then((id) => {
      const device = id === path ? this.known.get(id) : undefined;
      if (id === undefined || device === undefined) return id;
      const before = JSON.stringify(this.linkOf(id));
      device.address = text(changed.Address) ?? device.address;
      device.type = text(changed.AddressType) ?? device.type;
      if (typeof changed.Paired?.value === "boolean") device.paired = changed.Paired.value;
      device.name = text(changed.Alias) ?? device.name;
      const link = this.linkOf(id);
      if (link !== undefined && JSON.stringify(link) !== before) this.events?.changed(link);
      return id;
    });
    this.paths.set(path, applied);
  }

  /** A device's link went down: the phone it belongs to is gone, and every path of it forgotten. */
  private lost(path: string): void {
    const id = this.known.has(path) ? path : this.aliases.get(path);
    if (id === undefined) {
      this.paths.delete(path);
      this.events?.gone(path);
      return;
    }
    for (const [alias, of] of [...this.aliases]) {
      if (of !== id) continue;
      this.aliases.delete(alias);
      this.paths.delete(alias);
    }
    this.paths.delete(id);
    this.known.delete(id);
    this.events?.gone(id);
  }

  // ── Writes from the phones ─────────────────────────────────────────────────────────────────────

  /** A phone's link, from its device as BlueZ last described it. */
  private linkOf(id: string): PhoneLink | undefined {
    const device = this.known.get(id);
    return device === undefined ? undefined : { id, address: device.address, name: device.name, settled: addressSettled(device.address, device.type, device.paired) };
  }

  /**
   * The phone at a device path: asked of BlueZ once, and kept up to date by deviceChanged.
   *
   * A phone can reach burfdeck through a second device object. If BlueZ already had an object at
   * the phone's identity address (the phone seen before over classic Bluetooth, say), pairing
   * merges what it knew into the object the phone connected through, but keeps both, and BlueZ
   * then finds the device for each write by the link's address, which is now the identity address,
   * and may name the older object (`att_get_device` in src/gatt-database.c, `btd_adapter_
   * find_device` in src/adapter.c). Such a path is taken as the phone already known at that
   * address, so its writes are not taken for a new phone that never said hello.
   */
  private device(path: string): Promise<PhoneLink | undefined> {
    let found = this.paths.get(path);
    if (found === undefined) {
      found = inTime(this.call<Record<string, Variant>>(path, "org.freedesktop.DBus.Properties", "GetAll", "s", ["org.bluez.Device1"]), "who a phone is").then(
        (properties) => {
          const address = text(properties.Address) ?? "";
          // Gone while it was being looked up, or not a device with an address.
          if (address === "" || !this.paths.has(path)) return undefined;
          const earlier = [...this.known].find(([id, device]) => id !== path && sameAddress(device.address, address));
          if (earlier !== undefined) {
            this.aliases.set(path, earlier[0]);
            return earlier[0];
          }
          this.known.set(path, { address, type: text(properties.AddressType), paired: properties.Paired?.value === true, name: text(properties.Alias) ?? text(properties.Name) ?? address });
          return path;
        },
        () => undefined,
      );
      this.paths.set(path, found);
    }
    return found.then((id) => (id === undefined ? undefined : this.linkOf(id)));
  }

  /**
   * The phone that wrote, and the MTU BlueZ passes with the write. That MTU is the largest of the
   * link's channels (BlueZ 5.88's `append_options` in src/gatt-database.c reads it from
   * `bt_att_get_mtu`), which is more than one notification to the phone carries; burfdeck sizes its
   * notifications from it with notificationRoom in framing.ts.
   */
  private async writer(options: Record<string, Variant>): Promise<{ link: PhoneLink; mtu: number | undefined } | undefined> {
    const path = options.device?.value as string | undefined;
    if (path === undefined) return undefined;
    const link = await this.device(path);
    const mtu = options.mtu?.value as number | undefined;
    return link === undefined ? undefined : { link, mtu };
  }

  private async commandWritten(value: Buffer, options: Record<string, Variant>): Promise<void> {
    const writer = await this.writer(options);
    if (writer === undefined) throw new DBusError("org.bluez.Error.Failed", "burfdeck could not tell which phone wrote.");
    const answer = this.events?.command(writer.link, new Uint8Array(value), writer.mtu) ?? "not-authorized";
    if (answer === "not-authorized") throw new DBusError("org.bluez.Error.NotAuthorized", "This phone has not been allowed to drive presentations on this laptop.");
  }

  private async pointerWritten(value: Buffer, options: Record<string, Variant>): Promise<void> {
    const writer = await this.writer(options);
    if (writer !== undefined) this.events?.pointer(writer.link, new Uint8Array(value), writer.mtu);
  }
}

/** For the registration test: whether this computer has a Bluetooth adapter BlueZ knows, turned on. */
export async function adapterPresent(): Promise<boolean> {
  let bus: MessageBus | undefined;
  try {
    bus = dbus.systemBus();
    bus.on("error", () => undefined);
    const reply = await inTime(bus.call(new Message({ destination: "org.bluez", path: "/", interface: "org.freedesktop.DBus.ObjectManager", member: "GetManagedObjects" })), "a list of its adapters");
    const objects = (reply?.body[0] ?? {}) as Record<string, Record<string, Record<string, Variant>>>;
    return Object.values(objects).some((interfaces) => interfaces["org.bluez.Adapter1"]?.Powered?.value === true && interfaces["org.bluez.GattManager1"] !== undefined);
  } catch {
    return false;
  } finally {
    bus?.disconnect();
  }
}
