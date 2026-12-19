// The phone remote, as the presenter sees it on the laptop (issue 230): the question "Allow a phone
// to drive your presentations?", and the phone's state in a bar. To the Penpot boards "Laptop /
// Allow this phone" and "Laptop / Status bar: the phone" (the page "Phone remote").
//
// The laptop's Bluetooth service (../remote/) decides nothing on its own about a phone it has not
// met. The first time a paired phone says hello, the service holds it, and every other phone's
// messages too, until the presenter answers; it says so in the `remote` message, whose `asking`
// names the phone. The server passes that message to every window. This file draws it, and sends
// the presenter's answer back as `remote-answer`, which the server passes to the service.
//
// Why the question has to be quick to see and quick to answer: while it waits, every phone
// connected is sent nothing, so a phone already driving the lecture would freeze. So the dialog
// opens over everything the moment `asking` arrives, takes the keyboard, and closes by itself if
// the phone goes away before anyone answers (`asking` clears).
//
// Where it is asked. The window beside the editor always asks. While presenting, that window is
// usually behind the full-screen presenting windows, so the presenter view asks too (present.ts
// makes one of these for the presenter view only). The room's window never does: the audience
// should not see a pairing question, nor the phone's name. Whichever window is answered first,
// the service's next `remote` message clears `asking`, and the question closes everywhere. With
// the slides presented alone (no presenter view), only the window beside the editor asks, behind
// the slides; the phone waits until the presenter leaves the slides. That is a quick look, not a
// lecture, so holding the room's screen clear mattered more.
//
// Pairing itself (the six-digit number to confirm on both screens) is the desktop's own Bluetooth
// prompt, not burfdeck's, so the dialog shows no number. Refusing ("Not now") is remembered by the
// service only until burfdeck closes, so a mistaken refusal is undone by restarting; allowing is
// kept in remote-phones.json, and undone by unpairing the phone, as the dialog's footnote says.
import type { ClientMessage, RemoteStatus } from "../protocol.js";

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
  const made = document.createElement(tag);
  made.className = className;
  if (text !== undefined) made.textContent = text;
  return made;
};

/**
 * How long, in milliseconds, after the question opens before a key can answer it. The question
 * can open while the presenter is typing in nvim or pressing a clicker; without this, a space or
 * an Enter already on its way would answer it for them. A click with the mouse always counts.
 */
export const SETTLE = 400;

/**
 * The phone's state in a bar, in the design's four kinds:
 *
 *   connected     a green dot, "Phone connected · Pixel 10 Pro": an allowed phone is connected
 *   waiting       a grey dot, "Phone: waiting for one to connect": Bluetooth is on, no phone yet
 *   off           amber, "Bluetooth is off: phones can't connect": the presenter can fix this
 *   unavailable   muted text, no dot: no adapter, Linux's Bluetooth service is not running, or
 *                 Bluetooth refused the service. Nothing the presenter does in burfdeck changes
 *                 it, and nothing else in burfdeck is affected, so it stays quiet
 *
 * `detail` is the longer sentence shown on hover, and on a click in the window beside the editor.
 */
export interface PhoneState {
  kind: "connected" | "waiting" | "off" | "unavailable";
  text: string;
  detail: string;
}

export function phoneState(remote: RemoteStatus): PhoneState {
  if (remote.bluetooth === "off") return { kind: "off", text: "Bluetooth is off: phones can’t connect", detail: remote.problem ?? "Bluetooth is turned off. Turn it on in the desktop’s settings to use the phone remote; everything else works as before." };
  if (remote.bluetooth === "no-adapter" || remote.bluetooth === "no-bluez") return { kind: "unavailable", text: "No Bluetooth on this computer", detail: remote.problem ?? "This computer has no Bluetooth that burfdeck can use, so no phone can connect. Everything else works as before." };
  // Bluetooth refused the service. The design has no words of its own for this; it is drawn as
  // the quiet kind above, with the reason Bluetooth gave on hover.
  if (remote.bluetooth === "failed") return { kind: "unavailable", text: "Phone remote unavailable", detail: remote.problem ?? "Bluetooth would not offer the phone remote." };
  const allowed = remote.phones.filter((phone) => phone.state === "allowed").map((phone) => phone.name);
  const unpair = "To remove a phone, unpair it in your desktop’s Bluetooth settings.";
  if (allowed.length === 1) return { kind: "connected", text: `Phone connected · ${allowed[0] ?? ""}`, detail: `${allowed[0] ?? "A phone"} is connected and can drive your presentations. ${unpair}` };
  if (allowed.length > 1) return { kind: "connected", text: `${allowed.length} phones connected · ${allowed.join(", ")}`, detail: `${allowed.join(", ")} are connected and can drive your presentations. ${unpair}` };
  // A phone being asked about is not driving anything yet: the bar says so, and the dialog asks.
  if (remote.asking !== undefined) return { kind: "waiting", text: "Phone: waiting for your answer", detail: `“${remote.asking.name}” is asking to drive your presentations.` };
  return { kind: "waiting", text: "Phone: waiting for one to connect", detail: "burfdeck is offering the phone remote over Bluetooth. Open the burfdeck remote on a phone near this computer to connect; the first time, burfdeck asks here whether to allow it." };
}

/**
 * The question and the phone's state for one window. `where` is "window" for the window beside the
 * editor, whose bar is the status bar and whose state can be clicked for the details, and
 * "presenter" for the presenter view, whose bar is its top bar and which is drawn dark always.
 */
export class PhoneRemote {
  /** The question, over the window, dimmed behind. Hidden until a phone asks. */
  readonly dialog = element("div", "phone-overlay");
  /** The phone's state, for the window's bar. Hidden until the remote has said anything. */
  readonly status: HTMLElement;
  private readonly box = element("section", "phone-dialog");
  private readonly body = element("p", "phone-body");
  private readonly allow = element("button", "phone-allow", "Allow");
  private readonly notNow = element("button", "phone-not-now", "Not now");
  private readonly dot = element("i", "dot");
  private readonly words = element("span", "text");
  /** The phone asked about now, and when the question opened (see SETTLE). */
  private asking: { address: string; name: string; since: number } | undefined;
  /** A phone already answered, whose question is not opened again until the service moves on. */
  private answered: string | undefined;
  /** What had the keyboard before the question took it, given back when it closes. */
  private before: Element | null = null;
  private latest: PhoneState | undefined;
  /** Called with the phone's state when it is clicked in the window's status bar. */
  clicked: ((state: PhoneState) => void) | undefined;

  constructor(
    private readonly send: (message: ClientMessage) => void,
    where: "window" | "presenter",
  ) {
    this.status = element(where === "window" ? "button" : "span", "item phone-state");
    if (this.status instanceof HTMLButtonElement) {
      this.status.type = "button";
      // The design's Settings, which would list the phones allowed, is not built yet; a click
      // says in a notice what hovering says, for the keyboard and for a presenter who clicks.
      this.status.addEventListener("click", () => {
        if (this.latest !== undefined) this.clicked?.(this.latest);
      });
    }
    this.status.append(this.dot, this.words);
    this.status.hidden = true;

    this.dialog.hidden = true;
    this.dialog.dataset.where = where;
    this.box.setAttribute("role", "alertdialog");
    this.box.setAttribute("aria-modal", "true");
    this.box.setAttribute("aria-labelledby", "phone-title");
    this.box.setAttribute("aria-describedby", "phone-body");
    this.body.id = "phone-body";
    const icon = element("span", "phone-icon");
    icon.setAttribute("aria-hidden", "true");
    icon.append(element("i", "phone-outline"));
    const title = element("h2", "phone-title", "Allow a phone to drive your presentations?");
    title.id = "phone-title";
    const top = element("div", "phone-top");
    top.append(icon, title);
    const foot = element("div", "phone-foot");
    this.allow.type = "button";
    this.notNow.type = "button";
    this.notNow.title = "Not now (Esc). Asked again only after burfdeck restarts.";
    foot.append(element("span", "phone-note", "To remove it later, unpair it in your desktop’s Bluetooth settings."), this.notNow, this.allow);
    this.box.append(top, this.body, foot);
    this.dialog.append(this.box);
    this.allow.addEventListener("click", (event) => this.answer(true, event.detail === 0));
    this.notNow.addEventListener("click", (event) => this.answer(false, event.detail === 0));

    // While it is open, the question has the keyboard. Keys pressed anywhere else in the window
    // are stopped before the window's own handlers see them: the editor's Ctrl K, the slide's
    // arrows and P, the presenter view's Esc (which would end the presentation). Caught on their
    // way down, at the window, so it does not matter which element had focus.
    addEventListener(
      "keydown",
      (event) => {
        if (!this.open) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopImmediatePropagation();
          if (this.settled()) this.answer(false, false);
          return;
        }
        if (event.key === "Tab") {
          // Round the two buttons, never out of the dialog.
          event.preventDefault();
          event.stopImmediatePropagation();
          (document.activeElement === this.allow ? this.notNow : this.allow).focus();
          return;
        }
        if (event.target instanceof Node && this.box.contains(event.target)) {
          // Enter and Space on a button press it, once the question has settled. Nothing else in
          // the window hears the key.
          if (!this.settled() && (event.key === "Enter" || event.key === " ")) event.preventDefault();
          return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      { capture: true },
    );
    // A key pressed on the dialog's buttons goes no further than the dialog.
    this.dialog.addEventListener("keydown", (event) => event.stopPropagation());
  }

  /** Whether the question is open, so a window can leave its keys alone. */
  get open(): boolean {
    return !this.dialog.hidden;
  }

  /** The remote's latest state: the bar, and the question opened or closed to match it. */
  update(remote: RemoteStatus): void {
    const state = phoneState(remote);
    this.latest = state;
    this.status.hidden = false;
    this.status.dataset.kind = state.kind;
    this.words.textContent = state.text;
    this.status.title = state.detail;

    const asking = remote.asking;
    // The service has moved on from the phone answered (to another phone, or to none), so a
    // later question about it would be a new one.
    if (this.answered !== undefined && asking?.address !== this.answered) this.answered = undefined;
    if (asking === undefined || asking.address === this.answered) {
      this.close();
      return;
    }
    if (this.asking?.address === asking.address && this.open) {
      // The same question: only the name can have changed, which BlueZ may learn late.
      this.asking.name = asking.name;
      this.fillBody(asking.name);
      return;
    }
    this.asking = { ...asking, since: Date.now() };
    this.fillBody(asking.name);
    if (!this.open) this.before = document.activeElement;
    this.dialog.hidden = false;
    this.allow.focus();
  }

  private fillBody(name: string): void {
    this.body.textContent = `Your laptop has just paired with the phone “${name}” over Bluetooth. Allow it to drive your presentations? It will be able to move between slides, press the presenting keys, point at the screen and show your cues and notes. It can’t change your pages.`;
  }

  private settled(): boolean {
    return this.asking !== undefined && Date.now() - this.asking.since >= SETTLE;
  }

  /** Sends the presenter's answer. `byKey` is a button pressed from the keyboard, which waits for SETTLE. */
  private answer(allow: boolean, byKey: boolean): void {
    if (this.asking === undefined || (byKey && !this.settled())) return;
    this.send({ type: "remote-answer", address: this.asking.address, allow });
    // Closed at once rather than when the service says so, so the answer is seen to be taken; and
    // not opened again for this phone if the old state arrives once more before the new.
    this.answered = this.asking.address;
    this.close();
  }

  private close(): void {
    this.asking = undefined;
    if (!this.open) return;
    this.dialog.hidden = true;
    // The keyboard goes back where it was (nvim, most often), if that is still in the window.
    const before = this.before;
    this.before = null;
    if (before instanceof HTMLElement && before.isConnected) before.focus();
    else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }
}
