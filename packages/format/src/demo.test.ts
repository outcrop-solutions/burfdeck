// Live demos as the files give them: a demo's demo.toml, and the `::: demo` box a page names its
// demos in, with the warnings a page gets about them while it is written.
import { describe, expect, it } from "vitest";
import { checkPage, type CheckContext } from "./checks.js";
import { demosOf, readDemo, stepKind, stepsForPage } from "./demo.js";
import { readLayout } from "./files.js";
import { readPage } from "./page.js";

const lines = (...text: string[]): string => text.join("\n") + "\n";

describe("readDemo", () => {
  it("reads the title, shell, network and every step with its line", () => {
    const read = readDemo(
      lines('title = "Osmosis, simulated"', 'shell = "sh"', "network = true", "", "[[step]]", 'run = "python sim.py"', 'note = "Ask first."', "", "[[step]]", 'run = "ls"'),
      "demo.toml",
    );
    expect(read.problems).toEqual([]);
    expect(read.value).toEqual({
      title: "Osmosis, simulated",
      shell: "sh",
      network: true,
      asks: [],
      setup: [],
      prepare: [],
      cleanup: [],
      steps: [
        { run: "python sim.py", note: "Ask first.", line: 5 },
        { run: "ls", line: 9 },
      ],
    });
  });

  it("opens bash with no network, unless told otherwise, and may have no steps at all", () => {
    expect(readDemo("", "demo.toml")).toEqual({ value: { shell: "bash", network: false, asks: [], setup: [], prepare: [], steps: [], cleanup: [] }, problems: [] });
  });

  it("reads how many minutes the demo takes, and reports a length that is not a number above 0", () => {
    expect(readDemo("minutes = 6\n", "demo.toml").value?.minutes).toBe(6);
    expect(readDemo("minutes = 2.5\n", "demo.toml").value?.minutes).toBe(2.5);
    for (const bad of ["minutes = 0", "minutes = -3", 'minutes = "six"']) {
      const read = readDemo(`title = "Sim"\n${bad}\n`, "demo.toml");
      expect(read.value?.minutes).toBeUndefined();
      expect(read.problems).toHaveLength(1);
      expect(read.problems[0]?.line).toBe(2);
    }
  });

  it("keeps a step's lines but drops the last line break, which would be an Enter", () => {
    // In ''' quotes, as the guide says to write them: in """ quotes TOML itself joins a line ending
    // in a backslash to the next, and the shell would never see the backslash.
    const read = readDemo(lines("[[step]]", "run = '''", "python sim.py \\", "  --salt 0.9", "'''"), "demo.toml");
    expect(read.value?.steps[0]?.run).toBe("python sim.py \\\n  --salt 0.9");
  });

  it("reports mistakes on their lines, and keeps what it could read", () => {
    const read = readDemo(lines('shell = "bash -l"', "netwrok = true", "", "[[step]]", 'note = "No command."', "", "[[step]]", 'run = "ls"', "colour = 1"), "demo.toml");
    expect(read.problems.map(({ line, message }) => [line, message])).toEqual([
      [2, "Unknown field `netwrok`. Did you mean `network`?"],
      [1, '`shell` must be one program, such as "bash" or "sh".'],
      [4, "`run` in [step.0] is required."],
      [9, "Unknown field `colour` in [step.1]."],
    ]);
    expect(read.value?.steps).toEqual([{ run: "ls", line: 7 }]);
  });

  it("reads the questions Setup asks, its setup commands, and the cleanup commands, in order", () => {
    const read = readDemo(
      lines(
        "network = true",
        "[[ask]]",
        'question = "Where is your SSH key for GitHub?"',
        'default = "~/.ssh/id_ed25519"',
        'mount = "/root/.ssh/id_ed25519"',
        "[[ask]]",
        'question = "Your GitHub user name?"',
        'env = "GITHUB_USER"',
        "[[setup]]",
        'run = "ssh-add /root/.ssh/id_ed25519"',
        "[[cleanup]]",
        'run = "gh repo delete me/demo --yes"',
        "[[cleanup]]",
        "run = '''",
        "rm -rf /tmp/x",
        "'''",
      ),
      "demo.toml",
    );
    expect(read.problems).toEqual([]);
    expect(read.value?.asks).toEqual([
      { question: "Where is your SSH key for GitHub?", default: "~/.ssh/id_ed25519", mount: "/root/.ssh/id_ed25519", line: 2 },
      { question: "Your GitHub user name?", env: "GITHUB_USER", line: 6 },
    ]);
    expect(read.value?.setup).toEqual([{ run: "ssh-add /root/.ssh/id_ed25519", line: 9 }]);
    expect(read.value?.cleanup).toEqual([
      { run: "gh repo delete me/demo --yes", line: 11 },
      { run: "rm -rf /tmp/x", line: 13 },
    ]);
  });

  it("reads the prepare commands, which stand up what the demo works on, in order", () => {
    const read = readDemo(lines("[[setup]]", 'run = "gh auth status"', "[[prepare]]", 'run = "standup"', "[[prepare]]", 'run = "gh issue list"', "[[cleanup]]", 'run = "teardown"'), "demo.toml");
    expect(read.problems).toEqual([]);
    expect(read.value?.prepare).toEqual([
      { run: "standup", line: 3 },
      { run: "gh issue list", line: 5 },
    ]);
    expect(read.value?.cleanup).toEqual([{ run: "teardown", line: 7 }]);
  });

  it("reads a step that opens a web page in place of a command", () => {
    const read = readDemo(lines("[[step]]", 'open = "https://github.com/me/demo"', 'note = "The repository we made."', "[[step]]", 'run = "git log"'), "demo.toml");
    expect(read.problems).toEqual([]);
    expect(read.value?.steps).toEqual([
      { open: "https://github.com/me/demo", note: "The repository we made.", line: 1 },
      { run: "git log", line: 4 },
    ]);
  });

  it("reads a step that shows the demo browser again, and refuses one that also runs or opens something", () => {
    const read = readDemo(lines("[[step]]", "show-browser = true", 'note = "The design Claude made."', "[[step]]", "show-browser = true", 'open = "https://design.penpot.app/"', "[[step]]", "show-browser = false"), "demo.toml");
    expect(read.value?.steps).toEqual([{ showBrowser: true, note: "The design Claude made.", line: 1 }]);
    expect(read.problems.map((problem) => problem.message)).toEqual([
      "A step has one of `run`, `open`, `show-browser`, `mark` and `mark-page`: make them separate steps.",
      "`show-browser` is only ever `true`: leave it out for a step that does not show the browser.",
    ]);
  });

  it("reads a step that marks text, and one that marks the part of the page a selector names, each with words for the room", () => {
    const read = readDemo(
      lines(
        "[[step]]",
        'run = "mcp tools/list"',
        "[[step]]",
        'mark = "list_cards"',
        'callout = "The tool\'s name"',
        'note = "Point at it."',
        "[[step]]",
        'mark-page = " #readme h2 "',
        'callout = "Its title"',
        "[[step]]",
        'mark = "required"',
      ),
      "demo.toml",
    );
    expect(read.problems).toEqual([]);
    expect(read.value?.steps).toEqual([
      { run: "mcp tools/list", line: 1 },
      { mark: "list_cards", callout: "The tool's name", note: "Point at it.", line: 3 },
      { markPage: "#readme h2", callout: "Its title", line: 7 },
      { mark: "required", line: 10 },
    ]);
  });

  it("refuses an empty mark, a mark over two lines, an empty selector, and a mark beside another kind of step", () => {
    const read = readDemo(
      lines("[[step]]", 'mark = "  "', "[[step]]", 'mark = """', "one", "two", '"""', "[[step]]", 'mark-page = ""', "[[step]]", 'mark = "x"', 'run = "ls"', "[[step]]", 'mark = "x"', 'mark-page = "h1"', "[[step]]", "mark = 3"),
      "demo.toml",
    );
    expect(read.problems.map(({ line, message }) => [line, message])).toEqual([
      [2, "`mark` is empty: give the text to highlight, as the terminal or the page shows it."],
      [4, "`mark` is text on one line: mark one line at a time, in steps of their own."],
      [9, '`mark-page` is empty: give a CSS selector for the part of the page to highlight, such as "#readme h2".'],
      [10, "A step has one of `run`, `open`, `show-browser`, `mark` and `mark-page`: make them separate steps."],
      [13, "A step has one of `run`, `open`, `show-browser`, `mark` and `mark-page`: make them separate steps."],
      [17, "`mark` in [step.5] must be text, in quotes."],
    ]);
    expect(read.value?.steps).toEqual([]);
  });

  it("reports a callout on a step that marks nothing, or an empty one, and keeps the step without it", () => {
    const read = readDemo(lines("[[step]]", 'run = "ls"', 'callout = "The files"', "[[step]]", 'open = "https://example.com"', 'callout = "A page"', "[[step]]", 'mark = "README"', 'callout = " "'), "demo.toml");
    expect(read.problems.map(({ line, message }) => [line, message])).toEqual([
      [3, "`callout` is only for a `mark` or `mark-page` step: the words the room reads beside the mark."],
      [6, "`callout` is only for a `mark` or `mark-page` step: the words the room reads beside the mark."],
      [9, "`callout` is empty: give the words the room reads beside the mark, or leave it out."],
    ]);
    expect(read.value?.steps).toEqual([
      { run: "ls", line: 1 },
      { open: "https://example.com", line: 4 },
      { mark: "README", line: 7 },
    ]);
  });

  it("reads the page a step belongs to, with or without .md, and refuses a path", () => {
    const read = readDemo(lines("[[step]]", 'page = "save-loop"', 'run = "git status"', "[[step]]", 'page = "sharing.md"', 'run = "git push"', "[[step]]", 'page = "pages/sharing"', 'run = "git log"'), "demo.toml");
    expect(read.value?.steps).toEqual([
      { page: "save-loop", run: "git status", line: 1 },
      { page: "sharing", run: "git push", line: 4 },
      { run: "git log", line: 7 },
    ]);
    expect(read.problems.map((problem) => [problem.line, problem.message])).toEqual([[8, "`page` is a page's file name, without `.md`, such as \"save-loop\"."]]);
  });

  it("reports an ask, a step or a command written wrongly, and leaves it out", () => {
    const read = readDemo(
      lines(
        "[[ask]]",
        'question = "Key?"',
        "[[ask]]",
        'question = "Key?"',
        'mount = "root/key"',
        "[[ask]]",
        'question = "Name?"',
        'env = "GITHUB USER"',
        "[[step]]",
        'run = "ls"',
        'open = "https://example.com"',
        "[[step]]",
        'open = "github.com"',
        "[[cleanup]]",
        'run = ""',
      ),
      "demo.toml",
    );
    expect(read.problems.map(({ line, message }) => [line, message])).toEqual([
      [1, "Give an ask either `mount`, the path in the container its file is shown at, or `env`, the variable its answer is given in."],
      [5, '`mount` is a path inside the container, from its top, such as "/root/.ssh/id_ed25519".'],
      [8, '`env` is a variable\'s name: letters, digits and _, such as "GITHUB_USER".'],
      [15, "`run` is empty: give the command."],
      [9, "A step has one of `run`, `open`, `show-browser`, `mark` and `mark-page`: make them separate steps."],
      [13, "`open` is a web address starting http:// or https://."],
    ]);
    expect(read.value).toMatchObject({ asks: [], steps: [], cleanup: [] });
  });

  it("says a file that is not TOML is not, at its line", () => {
    expect(readDemo(lines("[[step]]", "run = ls"), "demo.toml").problems[0]?.line).toBe(2);
  });
});

describe("demosOf", () => {
  it("lists the names in the page's demo box, one a line, each on its own line of the page", () => {
    const page = readPage(lines("# Osmosis", "", "- A point", "", "::: demo", "osmosis-sim", "tonicity-check", ":::"));
    expect(demosOf(page)).toEqual([
      { name: "osmosis-sim", line: 6 },
      { name: "tonicity-check", line: 7 },
    ]);
  });

  it("takes names written as bullets too, and none from a page without the box", () => {
    expect(demosOf(readPage(lines("# A", "", "::: demo", "- one", "- two", ":::")))).toEqual([
      { name: "one", line: 4 },
      { name: "two", line: 5 },
    ]);
    expect(demosOf(readPage(lines("# A", "", "- B")))).toEqual([]);
  });
});

describe("the demo box in the page checks", () => {
  const titleBody = readLayout(lines('areas = """', "title", "body", '"""', "[box.body]", "flows = true"), "title-body.toml", "title-body").value;
  if (titleBody === undefined) throw new Error("title-body did not read");
  const context: CheckContext = { set: "presentation", layouts: { "title-body": titleBody }, demos: ["osmosis-sim"] };
  const check = (...page: string[]) => checkPage(readPage(lines(...page)), context).map(({ code, line, message }) => ({ code, line, message }));

  it("is on every layout, like notes, so it is never a box the layout lacks", () => {
    expect(check("# A", "", "- B", "", "::: demo", "osmosis-sim", ":::")).toEqual([]);
  });

  it("warns on the line of a demo the deck does not have, and says which it has", () => {
    expect(check("# A", "", "- B", "", "::: demo", "osmosis-sim", "osmosis-simm", ":::")).toEqual([
      {
        code: "unknown-demo",
        line: 7,
        message: 'The deck has no demo "osmosis-simm": make a folder demos/osmosis-simm/ with a Dockerfile and a demo.toml. Its demos are osmosis-sim.',
      },
    ]);
  });

  it("warns about a name that could not be a folder's, such as two on one line", () => {
    expect(check("# A", "", "::: demo", "osmosis-sim tonicity", ":::")[0]?.line).toBe(4);
  });

  it("checks no names when the deck's demos are not known", () => {
    const unknown: CheckContext = { set: context.set, layouts: context.layouts };
    expect(checkPage(readPage(lines("# A", "", "- B", "", "::: demo", "anything", ":::")), unknown)).toEqual([]);
  });

  it("never treats a picture in it as one on the slide", () => {
    expect(check("# A", "", "- B", "", "::: demo", "![x](https://example.com/x.png)", ":::").map(({ code }) => code)).not.toContain("web-picture");
  });
});

describe("a slide's demo steps (stepsForPage)", () => {
  const steps = [{ page: "intro" }, {}, { page: "commit" }, {}, {}, { page: "intro" }];

  it("gives a page's steps: one naming it, and those after it until another names a page", () => {
    expect(stepsForPage(steps, "intro")).toEqual([0, 1, 5]);
    expect(stepsForPage(steps, "commit")).toEqual([2, 3, 4]);
    expect(stepsForPage(steps, "elsewhere")).toEqual([]);
  });

  it("gives nothing to choose from when no step names a page, so every step is listed", () => {
    expect(stepsForPage([{}, {}], "intro")).toBeUndefined();
  });
});

describe("what a step does, in the one shape every list shows (stepKind)", () => {
  it("gives each kind of step its name and its text", () => {
    expect(stepKind({ run: "ls -l" })).toEqual({ kind: "run", text: "ls -l" });
    expect(stepKind({ open: "https://example.com" })).toEqual({ kind: "open", text: "https://example.com" });
    expect(stepKind({ showBrowser: true })).toEqual({ kind: "show-browser" });
    expect(stepKind({ mark: "list_cards" })).toEqual({ kind: "mark", text: "list_cards" });
    expect(stepKind({ markPage: "#readme h2" })).toEqual({ kind: "mark-page", text: "#readme h2" });
  });
});
