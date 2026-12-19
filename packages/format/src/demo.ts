// Reads live demos: a deck's `demos/<name>/demo.toml`, and the `::: demo` box a page names its
// demos in (summary, section 11, "Demos"; docs/file-formats.md, section 7).
//
// A demo is a Docker image built from its folder, shown as a terminal in place of the slide while
// presenting. Its demo.toml says what the terminal opens (`shell`), whether the container may reach
// the network, and the steps: the commands the app puts on the terminal's input line one at a
// time, for the presenter to run with Enter. The Dockerfile beside it is Docker's to read, not
// burfdeck's.
//
// This runs in Node (the server) and in Chromium (the checks run in both), so it must not use Node.
import { parse as parseToml, TomlError } from "smol-toml";
import type { Page } from "./page.js";
import { Checker, isTable, type FileProblem } from "./toml-check.js";

/** Every field that says what a step does; a step has exactly one of them. */
interface NoKind {
  run?: undefined;
  open?: undefined;
  showBrowser?: undefined;
  mark?: undefined;
  markPage?: undefined;
  callout?: undefined;
}

/**
 * One step of a demo, as the presenter steps through them: a command put on the terminal's input
 * line (`run`), a web page opened in the demo browser (`open`), the demo browser shown again as it
 * was left (`show-browser = true`), or a highlight drawn over what the room sees (`mark` or
 * `mark-page`). Only one of the five.
 */
export type DemoStep = (
  | (Omit<NoKind, "run"> & {
      /**
       * The command, put on the terminal's input line and never run by the app: the presenter
       * presses Enter. A step written over several lines keeps its lines, without a last line
       * break, since that break would be an Enter.
       */
      run: string;
    })
  | (Omit<NoKind, "open"> & {
      /**
       * A web address (http or https), opened when the presenter presses Enter on the step: in
       * Google Chrome, full screen on the presenter's own screen, with a live copy shown to the
       * room in place of the terminal (summary, section 11, "Demos").
       */
      open: string;
    })
  | (Omit<NoKind, "showBrowser"> & {
      /**
       * Shows the demo browser again, on the page it was left on, without loading it again: for a
       * demo where something in the terminal (an agent) changes a page the browser keeps open, and
       * the next step is to look at it. An `open` step would load its address afresh, which loses
       * whatever the page was connected to.
       */
      showBrowser: true;
    })
  | (Omit<NoKind, "mark" | "callout"> & {
      /**
       * Text to highlight when the presenter presses Enter on the step: its first match in the
       * output of the last command run, while the terminal is on show, or in the page, while the
       * demo browser is. One line, never empty. The step says only what to mark; how the mark
       * looks (a box, an underline or a highlighter, and its colour) is the theme's `[marks]`.
       */
      mark: string;
      /** Words the room reads beside the mark, such as "The tool's name". Where they go is the theme's. */
      callout?: string;
    })
  | (Omit<NoKind, "markPage" | "callout"> & {
      /**
       * A CSS selector naming the part of the demo browser's page to highlight, for text that is
       * not unique on the page or is not text at all, such as a button. Only the page has
       * selectors: with the demo browser left running behind the terminal, Enter shows it again,
       * marked, and with no page open the step finds nothing.
       */
      markPage: string;
      /** Words the room reads beside the mark. */
      callout?: string;
    })
) & {
  /** What to say about it, shown beside the step in the presenter view only. */
  note?: string;
  /**
   * The page this step, and the steps after it up to the next step naming a page, belong to: the
   * page's file name without `.md`. One demo can run through a whole lecture, a few steps on each
   * of a dozen slides; the presenter view then lists only the steps of the slide on show, and says
   * when they have all been run.
   */
  page?: string;
  /** The line of its `[[step]]` in demo.toml. */
  line: number;
};

/** What a step does, by the name its field has in demo.toml, as a remote is told it (docs/remote.md, `demo`). */
export const DEMO_STEP_KINDS = ["run", "open", "show-browser", "mark", "mark-page"] as const;
export type DemoStepKind = (typeof DEMO_STEP_KINDS)[number];

/**
 * A step's kind and its text, the one shape every list of steps shows: the command for `run`, the
 * web address for `open`, the text to highlight for `mark`, the CSS selector for `mark-page`, and
 * no text for `show-browser`. It takes any object with a step's fields, so it serves the steps as
 * demo.toml is read and as the windows are sent them. Kept here, beside `stepsForPage`, because the
 * presenter view, the assistant tools and the phone remote all describe steps and must agree.
 */
export function stepKind(step: { run?: string; open?: string; showBrowser?: boolean; mark?: string; markPage?: string }): { kind: DemoStepKind; text?: string } {
  if (step.open !== undefined) return { kind: "open", text: step.open };
  if (step.showBrowser === true) return { kind: "show-browser" };
  if (step.mark !== undefined) return { kind: "mark", text: step.mark };
  if (step.markPage !== undefined) return { kind: "mark-page", text: step.markPage };
  return { kind: "run", text: step.run ?? "" };
}

/** A command the app runs in the demo's container by itself: one of its setup, prepare or cleanup commands. */
export interface DemoCommand {
  run: string;
  /** The line of its `[[setup]]`, `[[prepare]]` or `[[cleanup]]` in demo.toml. */
  line: number;
}

/**
 * A question Setup asks the presenter before the demo's container starts, such as where their SSH
 * key is. The answer is kept on the presenter's computer, never in the deck, since it is about
 * their computer and not the lecture, and is asked again only when it no longer works.
 */
export interface DemoAsk {
  question: string;
  /** The answer offered before the presenter gives one. */
  default?: string;
  /**
   * The answer is a file or folder on the presenter's computer, shown inside the container at
   * this path, read-only. A leading `~/` in the answer is the presenter's home folder.
   */
  mount?: string;
  /** The answer is text, given to the container as this environment variable. */
  env?: string;
  /** The line of its `[[ask]]` in demo.toml. */
  line: number;
}

export interface Demo {
  /** Its name in the presenter view; the folder's name when not given. */
  title?: string;
  /**
   * How long it takes in the lecture, in minutes, for the presenter view's timing: a demo takes
   * several minutes where most slides take one, so knowing its length is what lets the presenter
   * view say how much time is left for the slides before it. Optional; more than 0.
   */
  minutes?: number;
  /** The program the terminal opens in the container: "bash" unless the image has only "sh". */
  shell: string;
  /**
   * Whether the container may reach the network while it runs. False unless the demo says so, so
   * nothing a demo does depends on the lecture hall's network, and nothing on the computer's
   * network is open to it.
   */
  network: boolean;
  /** Asked at Setup, before the container starts, since a file can only be shown to it then. */
  asks: DemoAsk[];
  /**
   * Run at Setup, once the container has started, in a terminal the presenter can type in: for
   * logging in, or unlocking an SSH key with its passphrase. Run in order; one that fails stops
   * the rest, since a later one usually needs the earlier.
   */
  setup: DemoCommand[];
  /**
   * Run at Setup and at Reset to stand up what the demo works on outside its container, such as a
   * repository with its issues and a board: after the setup commands (a login is then in place)
   * and after the cleanup commands, so what they make is never deleted straight away, in the same
   * terminal as the setup commands. Run in order; one that fails stops the rest and fails the demo.
   * Without these, a demo could only make such things in its steps, in front of the room: made in a
   * setup command, they were deleted by the cleanup that runs right after it.
   */
  prepare: DemoCommand[];
  steps: DemoStep[];
  /**
   * Run out of sight to undo what the demo did outside its container, such as a repository it made
   * on GitHub: at Setup (after the setup commands, so a login is in place, and before the prepare
   * commands), before Reset throws the container away, and when burfdeck closes. Each runs even
   * when one before it failed.
   */
  cleanup: DemoCommand[];
}

/** A demo named in a page's `::: demo` box, on its line of the page. */
export interface DemoName {
  name: string;
  line: number;
}

/** What a demo's name, its folder's, may be: lower case, words joined by hyphens, as every name. */
export const DEMO_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** A demo's `demo.toml`, read. `file` is its path, for the problems. */
export function readDemo(text: string, file: string): { value?: Demo; problems: FileProblem[] } {
  const check = new Checker(file, text);
  let top: Record<string, unknown>;
  try {
    top = parseToml(text);
  } catch (error) {
    const line = error instanceof TomlError ? error.line : 1;
    const message = error instanceof TomlError ? `Not valid TOML: ${error.message.split("\n")[0]}` : "Not valid TOML.";
    return { problems: [{ file, line, message }] };
  }
  check.onlyKnown(top, ["title", "minutes", "shell", "network", "ask", "setup", "prepare", "step", "cleanup"], []);
  const demo: Demo = { shell: "bash", network: false, asks: [], setup: [], prepare: [], steps: [], cleanup: [] };
  const title = check.string(top, "title", []);
  if (title !== undefined) demo.title = title;
  const minutes = check.number(top, "minutes", []);
  if (minutes !== undefined && minutes <= 0) check.problem(["minutes"], "`minutes` is how long the demo takes: more than 0, such as 6.");
  else if (minutes !== undefined) demo.minutes = minutes;
  const shell = check.string(top, "shell", []);
  if (shell !== undefined) {
    // The shell is started as one program, with no arguments, so a space would never work.
    if (shell.trim() === "" || /\s/.test(shell)) check.problem(["shell"], "`shell` must be one program, such as \"bash\" or \"sh\".");
    else demo.shell = shell;
  }
  demo.network = check.boolean(top, "network", []) ?? false;

  /** Each `[[key]]` table, with where it is; a problem for a key that is not a list of tables. */
  const tables = (key: string, what: string): { table: Record<string, unknown>; path: (string | number)[] }[] => {
    const value = top[key];
    if (value === undefined) return [];
    if (!(Array.isArray(value) && value.every(isTable))) {
      check.problem([key], `Each ${key} is a \`[[${key}]]\` table, ${what}.`);
      return [];
    }
    return value.map((table, index) => ({ table, path: [key, index] }));
  };
  /** A command's `run`: line breaks at its end dropped, since one would be an Enter. */
  const command = (table: Record<string, unknown>, path: (string | number)[], required: boolean): string | undefined => {
    const run = check.string(table, "run", path, required)?.replace(/\n+$/, "");
    if (run !== undefined && run.trim() === "") {
      check.problem([...path, "run"], "`run` is empty: give the command.");
      return undefined;
    }
    return run;
  };

  for (const { table, path } of tables("ask", "with the question in `question`")) {
    check.onlyKnown(table, ["question", "default", "mount", "env"], path);
    const question = check.string(table, "question", path, true);
    const answer = check.string(table, "default", path);
    const mount = check.string(table, "mount", path);
    const env = check.string(table, "env", path);
    if ((mount === undefined) === (env === undefined)) {
      check.problem(path, "Give an ask either `mount`, the path in the container its file is shown at, or `env`, the variable its answer is given in.");
      continue;
    }
    if (mount !== undefined && !mount.startsWith("/")) {
      check.problem([...path, "mount"], "`mount` is a path inside the container, from its top, such as \"/root/.ssh/id_ed25519\".");
      continue;
    }
    if (env !== undefined && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(env)) {
      check.problem([...path, "env"], "`env` is a variable's name: letters, digits and _, such as \"GITHUB_USER\".");
      continue;
    }
    if (question === undefined) continue;
    demo.asks.push({ question, ...(answer === undefined ? {} : { default: answer }), ...(mount === undefined ? {} : { mount }), ...(env === undefined ? {} : { env }), line: check.lineIn(file, path) });
  }

  for (const key of ["setup", "prepare", "cleanup"] as const) {
    for (const { table, path } of tables(key, "with the command in `run`")) {
      check.onlyKnown(table, ["run"], path);
      const run = command(table, path, true);
      if (run !== undefined) demo[key].push({ run, line: check.lineIn(file, path) });
    }
  }

  for (const { table, path } of tables("step", "with the command in `run`, a web address in `open`, `show-browser = true`, or text to highlight in `mark` or `mark-page`")) {
    check.onlyKnown(table, ["run", "open", "show-browser", "mark", "mark-page", "callout", "note", "page"], path);
    const note = check.string(table, "note", path);
    let page = check.string(table, "page", path);
    if (page !== undefined && !/^[^/\\\s]+$/.test(page.replace(/\.md$/, ""))) {
      check.problem([...path, "page"], "`page` is a page's file name, without `.md`, such as \"save-loop\".");
      page = undefined;
    }
    page = page?.replace(/\.md$/, "");
    const extra = { ...(note === undefined ? {} : { note }), ...(page === undefined ? {} : { page }), line: check.lineIn(file, path) };
    // A step does one thing. Two in one step would leave it unclear which Enter does, and in what
    // order, so the step is left out until it is split.
    const kinds = DEMO_STEP_KINDS.filter((kind) => table[kind] !== undefined);
    if (kinds.length > 1) {
      check.problem(path, "A step has one of `run`, `open`, `show-browser`, `mark` and `mark-page`: make them separate steps.");
      continue;
    }
    // A callout is words beside a mark; on any other step there is nothing for them to sit beside.
    // Reported, and the step kept without it, as an unknown field would be.
    let callout = check.string(table, "callout", path);
    if (callout !== undefined && kinds[0] !== "mark" && kinds[0] !== "mark-page") {
      check.problem([...path, "callout"], "`callout` is only for a `mark` or `mark-page` step: the words the room reads beside the mark.");
      callout = undefined;
    }
    if (callout !== undefined && callout.trim() === "") {
      check.problem([...path, "callout"], "`callout` is empty: give the words the room reads beside the mark, or leave it out.");
      callout = undefined;
    }
    if (table["show-browser"] !== undefined) {
      const show = check.boolean(table, "show-browser", path);
      if (show === undefined) continue;
      if (!show) {
        check.problem([...path, "show-browser"], "`show-browser` is only ever `true`: leave it out for a step that does not show the browser.");
        continue;
      }
      demo.steps.push({ showBrowser: true, ...extra });
      continue;
    }
    if (table.mark !== undefined) {
      const mark = check.string(table, "mark", path);
      if (mark === undefined) continue;
      if (mark.trim() === "") {
        check.problem([...path, "mark"], "`mark` is empty: give the text to highlight, as the terminal or the page shows it.");
        continue;
      }
      // The terminal is matched a line at a time, so text across a line break could never be found.
      if (mark.includes("\n")) {
        check.problem([...path, "mark"], "`mark` is text on one line: mark one line at a time, in steps of their own.");
        continue;
      }
      demo.steps.push({ mark, ...(callout === undefined ? {} : { callout }), ...extra });
      continue;
    }
    if (table["mark-page"] !== undefined) {
      const markPage = check.string(table, "mark-page", path);
      if (markPage === undefined) continue;
      if (markPage.trim() === "") {
        check.problem([...path, "mark-page"], "`mark-page` is empty: give a CSS selector for the part of the page to highlight, such as \"#readme h2\".");
        continue;
      }
      demo.steps.push({ markPage: markPage.trim(), ...(callout === undefined ? {} : { callout }), ...extra });
      continue;
    }
    if (table.open !== undefined) {
      const open = check.string(table, "open", path);
      if (open === undefined) continue;
      if (!/^https?:\/\/\S+$/.test(open)) {
        check.problem([...path, "open"], "`open` is a web address starting http:// or https://.");
        continue;
      }
      demo.steps.push({ open, ...extra });
      continue;
    }
    const run = command(table, path, true);
    if (run !== undefined) demo.steps.push({ run, ...extra });
  }
  return { value: demo, problems: check.problems };
}

/**
 * The demos a page names, in its `::: demo` box: one name a line, in the order they are shown.
 * A name may be written as a bullet too; the bullet is ignored. Empty without the box.
 */
export function demosOf(page: Page): DemoName[] {
  const names: DemoName[] = [];
  for (const item of page.boxes.demo?.items ?? []) {
    // A paragraph keeps its lines' breaks in its text, so each line is one name, on its own line.
    textOf(item.content)
      .split("\n")
      .forEach((line, index) => {
        const name = line.trim();
        if (name !== "") names.push({ name, line: item.line + index });
      });
  }
  return names;
}

/** The plain text of some markdown, line breaks kept. */
function textOf(nodes: unknown[]): string {
  return nodes
    .map((node) => {
      if (typeof node !== "object" || node === null) return "";
      const { type, value, children } = node as { type?: string; value?: unknown; children?: unknown[] };
      if (type === "break") return "\n";
      if (typeof value === "string") return value;
      return Array.isArray(children) ? textOf(children) : "";
    })
    .join("");
}

/**
 * The steps of a demo that belong to a page, by index: a step naming the page in `page`, and the
 * steps after it up to the next step naming a page. Undefined when the demo's steps name no pages
 * at all, so every step is listed on every slide, as before steps could be grouped.
 *
 * Here rather than in the presenter view because two places list a slide's steps and must agree:
 * the presenter view, and the server's answer to a phone used as a remote (`current_slide` while a
 * demo is on show). Two copies of the rule could list different steps for the same slide.
 */
export function stepsForPage(steps: readonly { page?: string }[], page: string | undefined): number[] | undefined {
  if (!steps.some((step) => step.page !== undefined)) return undefined;
  let current: string | undefined;
  const indexes: number[] = [];
  steps.forEach((step, index) => {
    current = step.page ?? current;
    if (current !== undefined && current === page) indexes.push(index);
  });
  return indexes;
}
