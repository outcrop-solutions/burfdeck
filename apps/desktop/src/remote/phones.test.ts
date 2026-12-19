// The phones the presenter has allowed, in remote-phones.json (docs/remote.md, "Allowing a phone").
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { localDay, PhoneFile } from "./phones.js";

let folder = "";
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "burfdeck-phones-"));
});
afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

describe("PhoneFile", () => {
  it("allows no phone until one is allowed, then remembers it in the file, by its address in either case", async () => {
    const phones = new PhoneFile(folder);
    expect(await phones.allowed("4C:2E:5E:11:A0:3B")).toBe(false);
    // At 8 pm on 18 December, this computer's time: the day written is the 18th wherever it is.
    await phones.allow("4C:2E:5E:11:A0:3B", "Pixel 10 Pro", { today: new Date(2026, 11, 18, 20, 0) });
    expect(JSON.parse(await readFile(join(folder, "remote-phones.json"), "utf8"))).toEqual([{ address: "4C:2E:5E:11:A0:3B", name: "Pixel 10 Pro", allowed: "2026-12-18" }]);
    // A second burfdeck, started later, reads the same file.
    expect(await new PhoneFile(folder).allowed("4c:2e:5e:11:a0:3b")).toBe(true);
  });

  it("replaces the line of an address the phone no longer uses, keeping every other", async () => {
    const phones = new PhoneFile(folder);
    await phones.allow("4C:CB:AD:B4:36:DD", "Pixel 10 Pro", { today: new Date(2026, 11, 18, 9, 0) });
    await phones.allow("AA:BB:CC:DD:EE:01", "Tablet", { today: new Date(2026, 11, 18, 9, 0) });
    await phones.allow("04:C8:B0:D4:33:87", "Pixel 10 Pro", { replacing: "4c:cb:ad:b4:36:dd", today: new Date(2026, 11, 18, 9, 5) });
    expect(await phones.list()).toEqual([
      { address: "AA:BB:CC:DD:EE:01", name: "Tablet", allowed: "2026-12-18" },
      { address: "04:C8:B0:D4:33:87", name: "Pixel 10 Pro", allowed: "2026-12-18" },
    ]);
  });

  it("keeps a refusal only until burfdeck closes", () => {
    const phones = new PhoneFile(folder);
    phones.refuse("AA:BB:CC:DD:EE:FF");
    expect(phones.refused("aa:bb:cc:dd:ee:ff")).toBe(true);
    expect(new PhoneFile(folder).refused("AA:BB:CC:DD:EE:FF")).toBe(false);
  });

  it("reads a file that is not a list of phones as none allowed, rather than failing", async () => {
    await writeFile(join(folder, "remote-phones.json"), "{ not json");
    expect(await new PhoneFile(folder).allowed("AA:BB:CC:DD:EE:FF")).toBe(false);
    await writeFile(join(folder, "remote-phones.json"), JSON.stringify([{ address: 3 }, { address: "AA:BB:CC:DD:EE:FF", name: "Phone", allowed: "2026-12-01" }]));
    expect(await new PhoneFile(folder).list()).toEqual([{ address: "AA:BB:CC:DD:EE:FF", name: "Phone", allowed: "2026-12-01" }]);
  });

  it("writes the day on this computer's calendar, not in UTC, from just after midnight to just before the next", () => {
    // toISOString gave the day in UTC: a phone allowed in the evening in America was written down
    // as allowed the next day, one allowed early in the morning in Europe the day before.
    expect(localDay(new Date(2026, 11, 18, 0, 1))).toBe("2026-12-18");
    expect(localDay(new Date(2026, 11, 18, 20, 0))).toBe("2026-12-18");
    expect(localDay(new Date(2026, 11, 18, 23, 59))).toBe("2026-12-18");
    expect(localDay(new Date(2027, 0, 5, 12, 0))).toBe("2027-01-05");
  });
});
