// What the server keeps about the marks a demo's `mark` steps draw on its terminal (summary,
// section 11, "Demos"; docs/file-formats.md, section 9, "Marks"), for demos.ts.
//
// The problem: a presenter wants to point at a tool's name in what a command printed without
// turning round to the screen. A mark step does that: Enter on it highlights its text, the first
// match in the output of the last command run, in both presenting windows at once.
//
// Why the windows find the text, not the server: the server holds only the bytes the shell wrote,
// escape codes and all. Which row and column a piece of text lands on is worked out by the
// terminal that draws it (xterm.js, in each window), from the terminal's width, its wrapping and
// every cursor movement the program made. Working that out a second time here would be a second
// terminal that could disagree with the one the room sees. So the server only says "mark this",
// and each window searches its own copy and says whether it found it.
//
// What the server does keep:
//
//   Where the last command started. "The output of the last command run" needs a starting point.
//   When Enter reaches the shell, the windows are told (`demo-command`) before the Enter is
//   passed on, so the message arrives ahead of anything the command prints, and each window marks
//   that place in its terminal. The server also remembers how far into the terminal's saved output
//   that was, so a window that opens the demo later is sent its replay in two parts with the same
//   message between them, and knows the same starting point.
//
//   The marks on show. Marks add up within one command's output (three steps, three marks, their
//   callouts numbered 1, 2, 3), and a window that opens the demo while they are on show is sent
//   them again after its replay. They are forgotten when the next command runs and when the demo
//   is left, as the windows forget them.
//
//   What was found. Each mark step that has run is found or not, for the presenter view ("Not
//   found" beside the step) and the phone remote. That is kept in DemoRoom's record of what each
//   mark step found (its `found`), shared with the marks on web pages (page-layer.ts), so the
//   step list reads the same whichever surface a mark was drawn on.
import type { ServerMessage } from "@burfdeck/desktop/protocol";

/** One mark on show: its step, and what the windows are told to draw. */
interface Shown {
  step: number;
  text: string;
  callout?: string;
}

/** One demo's marks. */
interface DemoMarks {
  /**
   * How many characters into the terminal's saved output (Session.backlog in demos.ts) the last
   * command was run; undefined before any command has run in this shell.
   */
  commandAt?: number;
  shown: Shown[];
  /** The mark steps sent to the windows in this shell, whose answers are taken. */
  asked: Set<number>;
}

export class TerminalMarks {
  private readonly demos = new Map<string, DemoMarks>();

  /**
   * `toWatchers` sends a message to the windows showing a demo; `found` is DemoRoom's record of
   * whether each of a demo's mark steps found what it marks; `changed` tells every window the
   * demos' state again (DemoRoom.message), when that record has changed.
   */
  constructor(
    private readonly toWatchers: (name: string, message: ServerMessage) => void,
    private readonly found: (name: string) => Map<number, boolean>,
    private readonly changed: () => void,
  ) {}

  private of(name: string): DemoMarks {
    let marks = this.demos.get(name);
    if (marks === undefined) this.demos.set(name, (marks = { shown: [], asked: new Set() }));
    return marks;
  }

  /**
   * Enter reached demo `name`'s shell, `at` characters into its saved output: the windows are told,
   * which clears the marks on show. Called before the Enter is written to the shell.
   */
  commandRan(name: string, at: number): void {
    const marks = this.of(name);
    marks.commandAt = at;
    marks.shown = [];
    this.toWatchers(name, { type: "demo-command", demo: name });
  }

  /** The start of a demo's saved output was cut off, `removed` characters of it: the place of the last command moves with it. */
  trimmed(name: string, removed: number): void {
    const marks = this.demos.get(name);
    // A command whose start was cut off: everything kept is its output.
    if (marks?.commandAt !== undefined) marks.commandAt = Math.max(0, marks.commandAt - removed);
  }

  /**
   * Enter on `mark` step `step` while the terminal is on show: the windows are sent `text` to find
   * and draw, and what they found comes back through `report`. Until then the step has no answer,
   * so an answer from an earlier run of it is not shown as this one's.
   */
  enter(name: string, step: number, text: string, callout: string | undefined): void {
    const marks = this.of(name);
    marks.asked.add(step);
    this.found(name).delete(step);
    // Enter pressed again on a step already marked draws nothing new; the windows say again that it is there.
    if (!marks.shown.some((shown) => shown.step === step)) marks.shown.push({ step, text, ...(callout === undefined ? {} : { callout }) });
    this.changed();
    this.toWatchers(name, { type: "demo-mark", demo: name, step, text, ...(callout === undefined ? {} : { callout }) });
  }

  /**
   * A window says whether it found mark step `step`'s text. Found in either window counts as
   * found: a window that opened the demo later may hold less of what was printed.
   */
  report(name: string, step: number, found: boolean): void {
    // An answer that comes after a command has cleared the mark is still the step's answer; one
    // about a step never sent to the windows is not.
    if (this.demos.get(name)?.asked.has(step) !== true) return;
    const record = this.found(name);
    if (record.get(step) === true || record.get(step) === found) return;
    record.set(step, found);
    this.changed();
  }

  /** The demo was left: its marks are no longer on show. Where the last command ran is kept. */
  left(name: string): void {
    const marks = this.demos.get(name);
    if (marks !== undefined) marks.shown = [];
  }

  /** The demo's shell ended, or was replaced by a fresh one: it has run no command, and shows no marks. */
  ended(name: string): void {
    this.demos.delete(name);
  }

  /**
   * What a window opening demo `name` is sent, given everything the terminal has written: the
   * replay, split where the last command ran with `demo-command` between, then the marks on show.
   */
  replay(name: string, backlog: string): ServerMessage[] {
    const marks = this.demos.get(name);
    const at = marks?.commandAt;
    const messages: ServerMessage[] =
      at === undefined
        ? [{ type: "demo-output", demo: name, data: backlog, replay: true }]
        : [
            { type: "demo-output", demo: name, data: backlog.slice(0, at), replay: true },
            { type: "demo-command", demo: name },
            { type: "demo-output", demo: name, data: backlog.slice(at) },
          ];
    for (const shown of marks?.shown ?? []) messages.push({ type: "demo-mark", demo: name, ...shown });
    return messages;
  }
}
