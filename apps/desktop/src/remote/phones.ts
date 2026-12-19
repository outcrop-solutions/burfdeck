// The phones the presenter has allowed to drive presentations, remembered in burfdeck's settings
// folder as remote-phones.json, beside recent.json (docs/remote.md, "Allowing a phone"):
//
//   [{ "address": "4C:2E:5E:11:A0:3B", "name": "Pixel 10 Pro", "allowed": "2026-12-18" }]
//
// A phone is known by the Bluetooth address BlueZ gives it once paired: its identity address, which
// stays the same when the phone changes the address it broadcasts. Never by the random id the phone
// app sends in `hello`, which any app could copy. A phone pairing for the first time connects under
// a private address and has its identity address only once pairing ends; the service waits for it
// before asking, so the address written here is the lasting one (service.ts, `hold`).
//
// A line written before that wait existed may hold a private address. It does no harm: no phone
// will use that address again, so it never lets anything in, and the phone is asked about once
// more and written down under its identity address. It cannot be told apart from a public address
// by looking at it, so it is left for the person to remove.
//
// Being paired is not enough on its own. A laptop is paired with headphones, a keyboard, a friend's
// phone once used to share a file; none of those should be able to move a lecture on. So the first
// time a phone says hello, the presenter is asked, and only "Allow" is written here.
//
// A refusal is kept in memory only, until burfdeck closes: a phone that reconnects by itself every
// few seconds does not ask again and again, and a refusal made by mistake is undone by restarting.
// Removing a line from the file makes burfdeck ask again; removing the pairing in the desktop's
// Bluetooth settings stops the phone at once, because BlueZ then refuses its link.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export interface AllowedPhone {
  address: string;
  name: string;
  /** The day it was allowed, YYYY-MM-DD, for the person reading the file. */
  allowed: string;
}

/** Which phones may drive presentations: asked of by the remote's service, answered from the file. */
export interface PhoneList {
  /** Whether the phone at `address` was allowed, now or in an earlier session. */
  allowed(address: string): Promise<boolean>;
  /** Whether it was refused since burfdeck opened. */
  refused(address: string): boolean;
  /**
   * Remembers that the presenter allowed it, in the file. With `replacing`, the line for that
   * address goes: the same phone, allowed under an address it no longer uses.
   */
  allow(address: string, name: string, options?: { replacing?: string }): Promise<void>;
  /** Remembers, until burfdeck closes, that the presenter refused it. */
  refuse(address: string): void;
}

/**
 * The day, YYYY-MM-DD, on this computer's calendar. Not toISOString's, which is the day in UTC: a
 * phone allowed at 8 pm in Chicago was written down as allowed the next day.
 */
export function localDay(at: Date): string {
  const two = (value: number): string => String(value).padStart(2, "0");
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
}

/** Addresses compared as BlueZ may write them: upper or lower case. */
const same = (a: string, b: string): boolean => a.toUpperCase() === b.toUpperCase();

/** The phone list kept in `folder`/remote-phones.json: burfdeck's settings folder in the app. */
export class PhoneFile implements PhoneList {
  private readonly refusals = new Set<string>();
  readonly file: string;

  constructor(folder: string) {
    this.file = join(folder, "remote-phones.json");
  }

  /** The phones in the file. A missing file, or one that does not read, lists none rather than failing. */
  async list(): Promise<AllowedPhone[]> {
    let listed: unknown;
    try {
      listed = JSON.parse(await readFile(this.file, "utf8"));
    } catch {
      return [];
    }
    if (!Array.isArray(listed)) return [];
    return listed.filter(
      (entry): entry is AllowedPhone => typeof entry === "object" && entry !== null && typeof (entry as AllowedPhone).address === "string" && typeof (entry as AllowedPhone).name === "string",
    );
  }

  async allowed(address: string): Promise<boolean> {
    return (await this.list()).some((phone) => same(phone.address, address));
  }

  refused(address: string): boolean {
    return this.refusals.has(address.toUpperCase());
  }

  async allow(address: string, name: string, options: { replacing?: string; today?: Date } = {}): Promise<void> {
    const { replacing, today = new Date() } = options;
    this.refusals.delete(address.toUpperCase());
    const others = (await this.list()).filter((phone) => !same(phone.address, address) && (replacing === undefined || !same(phone.address, replacing)));
    const list = [...others, { address, name, allowed: localDay(today) }];
    await mkdir(dirname(this.file), { recursive: true });
    // Written beside and moved into place, so burfdeck closing halfway never leaves half a file,
    // which would read as no phones allowed at all.
    const writing = `${this.file}.${process.pid}.tmp`;
    await writeFile(writing, JSON.stringify(list, null, 2) + "\n");
    await rename(writing, this.file);
  }

  refuse(address: string): void {
    this.refusals.add(address.toUpperCase());
  }
}
