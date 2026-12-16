// The demos' Setup dialog (summary, section 11, "Demos"): what Setup asks the presenter, over the
// window that started it (the title bar's Demos button, or the presenter view's "Set up now" and
// Reset).
//
// Some demos need something of the presenter's computer, or of the presenter, before they can run.
// A demo that pushes to GitHub needs the presenter's SSH key shown inside its container, and the
// key unlocked with its passphrase. Neither can be in the deck: the deck goes into git, and a path
// on one computer or a passphrase has no place there. So Setup asks.
//
// It asks in two ways, because the two kinds of thing arrive at different times:
//
//   Questions (`[[ask]]`)       a form, before the containers start, since a file can only be
//                               shown to a container as it starts. The answers are kept on this
//                               computer by the server, and the form comes back only for a question
//                               never answered here, or one whose answer stopped working.
//   Setup commands (`[[setup]]`) a terminal, once a demo's container is running, for whatever its
//                               commands ask: a passphrase for ssh-add, a login. Only the presenter
//                               sees it; the room is still looking at the slides. Stop setup, or
//                               Ctrl ] as in a demo, stops the commands and leaves the demo not
//                               ready: every other key is the commands', Esc included, so the way
//                               out has to be one no command uses.
//
// Setup commands are often logins, and a login in a container cannot open a browser: `gh auth
// login` prints a code and an address to type it at, `claude` prints a long address and waits for
// a code pasted back. So under the terminal, every web address its commands print gets a button
// that opens it in the presenter's own browser, outside the container, and every one-time code is
// put on the clipboard as it appears, with a button to copy it again (setup-finds.ts says how they
// are found). Copy and Paste buttons, and Ctrl Shift C and V in the terminal, do the rest.
//
// Nothing here runs anything: the server runs the commands (packages/server/src/demos.ts), and
// this draws the terminal it sends and sends back the keys typed into it.
import type { ClientMessage, DemoQuestion, ServerMessage } from "../protocol.js";
import { demoKey } from "./demo-keys.js";
import { DemoTerminal } from "./demo-terminal.js";
import { findIn, shortLink } from "./setup-finds.js";
import { copyText, openLink } from "./system.js";

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
  const made = document.createElement(tag);
  made.className = className;
  if (text !== undefined) made.textContent = text;
  return made;
};

/**
 * How much of the setup terminal's latest output is searched for addresses and codes. A login
 * prints both within a few lines; a long build before it should not make every output slower.
 */
const SEARCHED = 20_000;
/** At most this many addresses, and as many codes, are offered: the latest. */
const OFFERED = 3;

/** The setup terminal's colours: the app's own dark terminal, as the editor panel's nvim is drawn. */
const SETUP_LOOK = {
  font: "Atkinson Hyperlegible Mono",
  size: 14,
  lineHeight: 1.3,
  background: "#141114",
  foreground: "#f6eedc",
  canvas: { width: 1920, height: 1080 },
};

export class DemoSetupDialog {
  /** The dialog and the dimmed window behind it, hidden until Setup asks something. */
  readonly element = element("div", "export-overlay demo-setup-overlay");
  private readonly dialog = element("div", "export-dialog demo-setup-dialog");
  private readonly terminal: DemoTerminal;
  /** The setup terminal's channel while one is shown. */
  private channel: string | undefined;
  /** Whether its commands are still running, so Stop setup and Ctrl ] still apply. */
  private running = false;
  private closeSoon: ReturnType<typeof setTimeout> | undefined;
  /** The setup terminal's output so far (its latest part), searched for addresses and codes. */
  private output = "";
  /** The addresses and codes offered under the terminal, and the codes already copied as they appeared. */
  private readonly finds = element("div", "demo-setup-finds");
  private offered = "";
  private readonly copiedCodes = new Set<string>();
  /** The text last put on the clipboard from the dialog, so its button can say "Copied". */
  private onClipboard: string | undefined;
  private copyButton: HTMLButtonElement | undefined;

  constructor(private readonly send: (message: ClientMessage) => void) {
    this.element.hidden = true;
    this.element.append(this.dialog);
    this.terminal = new DemoTerminal("setup", send);
    this.terminal.selected = (some) => {
      if (this.copyButton !== undefined) this.copyButton.disabled = !some;
    };
    this.terminal.copied = (text) => this.copiedNow(text);
    // Keys typed in the dialog stay in it: the window's own keys (Ctrl K, P) must not act behind it.
    // Ctrl ] in the setup terminal stops its commands.
    this.dialog.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (this.channel !== undefined && this.running && demoKey(event) === "back") {
        event.preventDefault();
        this.stop();
      }
    });
  }

  /** Whether the dialog is open, so the window can leave its keys alone. */
  get open(): boolean {
    return !this.element.hidden;
  }

  /** Takes the messages that are the dialog's. True when `message` was one. */
  handle(message: ServerMessage): boolean {
    if (message.type === "demos-ask") {
      this.ask(message.questions);
      return true;
    }
    if (message.type === "demo-setup-terminal") {
      this.setupTerminal(message);
      return true;
    }
    if ((message.type === "demo-output" || message.type === "demo-ended") && message.demo === this.channel) {
      if (message.type === "demo-output") {
        this.terminal.output(message.demo, message.data, message.replay === true);
        this.output = ((message.replay === true ? "" : this.output) + message.data).slice(-SEARCHED);
        this.offer();
      }
      return true;
    }
    return false;
  }

  /** The questions, as a form: each demo's under its title, filled with the answer given last. */
  private ask(questions: DemoQuestion[]): void {
    clearTimeout(this.closeSoon);
    this.closeTerminal();
    const head = element("div", "export-head");
    const titles = element("div", "demo-setup-titles");
    titles.append(
      element("h2", "export-title", "Demo setup"),
      element("p", "export-deck", "The demos need to know these. The answers are kept on this computer, not in the deck, and asked again only if one stops working."),
    );
    head.append(titles);
    const body = element("form", "export-body");
    const inputs: { question: DemoQuestion; input: HTMLInputElement }[] = [];
    const titlesSeen = new Set<string>();
    for (const question of questions) {
      if (!titlesSeen.has(question.demo)) {
        titlesSeen.add(question.demo);
        body.append(element("div", "export-label", question.title));
      }
      const row = element("label", "demo-ask");
      const input = element("input", "export-path");
      input.value = question.answer;
      input.spellcheck = false;
      if (question.file) input.placeholder = "A path on this computer, such as ~/.ssh/id_ed25519";
      row.append(element("span", "demo-question", question.question), input);
      if (question.problem !== undefined) row.append(element("span", "demo-ask-problem", question.problem));
      body.append(row);
      inputs.push({ question, input });
    }
    const foot = element("div", "export-foot");
    const cancel = element("button", "export-cancel", "Cancel");
    cancel.type = "button";
    const go = element("button", "export-go demo-setup-go", "Continue");
    go.type = "submit";
    go.setAttribute("form", "demo-setup-form");
    body.id = "demo-setup-form";
    foot.append(element("span", "export-note", "Demos with questions are not started until they are answered."), cancel, go);
    body.addEventListener("submit", (event) => {
      event.preventDefault();
      this.send({ type: "demos-answers", answers: inputs.map(({ question, input }) => ({ demo: question.demo, key: question.key, answer: input.value })) });
      this.hide();
    });
    cancel.addEventListener("click", () => {
      this.send({ type: "demos-answers" });
      this.hide();
    });
    this.dialog.replaceChildren(head, body, foot);
    this.element.hidden = false;
    (inputs.find(({ question }) => question.problem !== undefined)?.input ?? inputs[0]?.input)?.focus();
  }

  /** A demo's setup commands' terminal: shown while they run, closed by itself once they worked. */
  private setupTerminal(message: Extract<ServerMessage, { type: "demo-setup-terminal" }>): void {
    clearTimeout(this.closeSoon);
    if (message.state === "running") {
      const head = element("div", "export-head");
      const titles = element("div", "demo-setup-titles");
      titles.append(
        element("h2", "export-title", `Setting up ${message.title}`),
        element(
          "p",
          "export-deck",
          "Its setup commands are running. Type what they ask, such as a passphrase or a login: only you see this, not the room. A web address opens in your browser when clicked; Ctrl Shift C and V copy and paste.",
        ),
      );
      head.append(titles);
      const body = element("div", "export-body demo-setup-body");
      this.output = "";
      this.offered = "";
      this.copiedCodes.clear();
      this.onClipboard = undefined;
      this.finds.replaceChildren();
      this.finds.hidden = true;
      body.append(this.finds);
      const foot = element("div", "export-foot");
      const copy = element("button", "export-cancel demo-setup-copy", "Copy");
      copy.type = "button";
      copy.disabled = true;
      copy.title = "Copy what is selected in the terminal (Ctrl Shift C)";
      copy.addEventListener("click", () => this.terminal.copy());
      this.copyButton = copy;
      const paste = element("button", "export-cancel demo-setup-paste", "Paste");
      paste.type = "button";
      paste.title = "Type what is on the clipboard into the terminal (Ctrl Shift V)";
      paste.addEventListener("click", () => void this.terminal.paste());
      const stop = element("button", "export-cancel demo-setup-stop", "Stop setup");
      stop.type = "button";
      stop.addEventListener("click", () => this.stop());
      foot.append(element("span", "export-note", "Ctrl ] stops it too. The demo is then not ready until Setup runs again."), copy, paste, stop);
      this.dialog.replaceChildren(head, body, foot);
      this.running = true;
      this.element.hidden = false;
      // In the page before the terminal is drawn, so it can measure its characters and take keys.
      body.prepend(this.terminal.root);
      this.channel = message.channel;
      this.terminal.show(message.channel, SETUP_LOOK);
      return;
    }
    if (message.channel !== this.channel) return;
    this.running = false;
    // The commands have ended: Stop setup no longer applies.
    this.dialog.querySelector(".export-foot")?.remove();
    if (message.state === "done") {
      this.closeSoon = setTimeout(() => this.hide(), 800);
      return;
    }
    // Failed: the terminal stays, with why, until closed.
    const foot = element("div", "export-foot");
    const close = element("button", "export-cancel", "Close");
    close.type = "button";
    close.addEventListener("click", () => this.hide());
    foot.append(element("span", "export-failed demo-setup-failed", message.detail ?? "A setup command failed."), close);
    this.dialog.append(foot);
    close.focus();
  }

  /**
   * Offers the web addresses and one-time codes in the setup terminal's output under it, the
   * latest few of each. A code is put on the clipboard the first time it appears: it is what the
   * presenter will be asked to type next, on the page the address opens.
   */
  private offer(): void {
    const found = findIn(this.output);
    for (const code of found.codes) {
      if (this.copiedCodes.has(code)) continue;
      this.copiedCodes.add(code);
      copyText(code);
      this.onClipboard = code;
    }
    const links = found.links.slice(-OFFERED);
    const codes = found.codes.slice(-OFFERED);
    const offered = JSON.stringify([links, codes, this.onClipboard]);
    if (offered === this.offered) return;
    this.offered = offered;
    const items: HTMLElement[] = [];
    for (const code of codes) {
      const item = element("div", "demo-find");
      const button = element("button", "export-cancel demo-find-copy", this.onClipboard === code ? "Copied" : "Copy");
      button.type = "button";
      button.addEventListener("click", () => {
        copyText(code);
        this.copiedNow(code);
      });
      item.append(element("span", "demo-find-label", "Code"), element("code", "demo-find-code", code), button);
      items.push(item);
    }
    for (const link of links) {
      const item = element("div", "demo-find");
      const open = element("button", "export-go demo-find-open", `Open ${shortLink(link)}`);
      open.type = "button";
      open.title = `Open ${link} in your browser`;
      open.addEventListener("click", () => {
        openLink(link);
        this.terminal.focus();
      });
      const copy = element("button", "export-cancel demo-find-copy", this.onClipboard === link ? "Copied" : "Copy");
      copy.type = "button";
      copy.addEventListener("click", () => {
        copyText(link);
        this.copiedNow(link);
      });
      item.append(open, copy);
      items.push(item);
    }
    this.finds.replaceChildren(...items);
    this.finds.hidden = items.length === 0;
  }

  /** Something was put on the clipboard: the button of what was found that holds it says so. */
  private copiedNow(text: string): void {
    this.onClipboard = text;
    this.offered = "";
    this.offer();
    this.terminal.focus();
  }

  /** Stops the setup commands; the server says when they have ended, as failed, and why. */
  private stop(): void {
    if (this.channel === undefined || !this.running) return;
    this.send({ type: "demo-setup-stop", demo: this.channel });
  }

  private closeTerminal(): void {
    this.copyButton = undefined;
    if (this.channel === undefined) return;
    this.terminal.close(false);
    this.channel = undefined;
    this.running = false;
  }

  private hide(): void {
    this.closeTerminal();
    this.element.hidden = true;
    this.dialog.replaceChildren();
  }
}
