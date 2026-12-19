import type { ServerMessage } from "@burfdeck/desktop/protocol";
import { describe, expect, it } from "vitest";
import { TerminalMarks } from "./terminal-marks.js";

/**
 * A TerminalMarks with what it sends to the windows showing a demo, the record of what each mark
 * step found (DemoRoom's `found`), and how often it said the demos changed.
 */
function marks(): { marks: TerminalMarks; sent: ServerMessage[]; found: Map<number, boolean>; changes: () => number } {
  const sent: ServerMessage[] = [];
  const found = new Map<number, boolean>();
  let changes = 0;
  return {
    marks: new TerminalMarks(
      (_name, message) => sent.push(message),
      () => found,
      () => changes++,
    ),
    sent,
    found,
    changes: () => changes,
  };
}

describe("a demo's marks on its terminal, as the server keeps them", () => {
  it("tells the windows when a command runs, and what to mark", () => {
    const { marks: kept, sent } = marks();
    kept.commandRan("board", 120);
    kept.enter("board", 3, "list_cards", "The tool's name");
    expect(sent).toEqual([
      { type: "demo-command", demo: "board" },
      { type: "demo-mark", demo: "board", step: 3, text: "list_cards", callout: "The tool's name" },
    ]);
  });

  it("splits the replay where the last command ran, and sends the marks on show after it", () => {
    const { marks: kept } = marks();
    const backlog = "$ seq 3\r\n1\r\n2\r\n3\r\n$ cat tools.txt\r\nlist_cards\r\n$ ";
    expect(kept.replay("board", backlog)).toEqual([{ type: "demo-output", demo: "board", data: backlog, replay: true }]);
    const at = backlog.indexOf("$ cat") + "$ cat tools.txt".length;
    kept.commandRan("board", at);
    kept.enter("board", 4, "list_cards", undefined);
    kept.enter("board", 5, "required", "What it needs");
    expect(kept.replay("board", backlog)).toEqual([
      { type: "demo-output", demo: "board", data: backlog.slice(0, at), replay: true },
      { type: "demo-command", demo: "board" },
      { type: "demo-output", demo: "board", data: "\r\nlist_cards\r\n$ " },
      { type: "demo-mark", demo: "board", step: 4, text: "list_cards" },
      { type: "demo-mark", demo: "board", step: 5, text: "required", callout: "What it needs" },
    ]);
    // Leaving the demo clears the marks; where the command ran is kept, for the next mark.
    kept.left("board");
    expect(kept.replay("board", backlog)).toHaveLength(3);
    // The next command clears them too.
    kept.enter("board", 4, "list_cards", undefined);
    kept.commandRan("board", backlog.length);
    expect(kept.replay("board", backlog).filter((message) => message.type === "demo-mark")).toEqual([]);
  });

  it("moves the command's place when the start of the saved output is cut off", () => {
    const { marks: kept } = marks();
    kept.commandRan("board", 100);
    kept.trimmed("board", 40);
    expect(kept.replay("board", "x".repeat(80))[0]).toMatchObject({ data: "x".repeat(60) });
    // Cut off past it: everything kept is the command's output.
    kept.trimmed("board", 100);
    expect(kept.replay("board", "x".repeat(80))[0]).toMatchObject({ data: "" });
  });

  it("forgets where the last command ran, and the marks, when the shell ends", () => {
    const { marks: kept } = marks();
    kept.commandRan("board", 10);
    kept.enter("board", 1, "x", undefined);
    kept.ended("board");
    expect(kept.replay("board", "abc")).toEqual([{ type: "demo-output", demo: "board", data: "abc", replay: true }]);
  });

  it("records whether each mark step's text was found, found in either window counting as found", () => {
    const { marks: kept, found, changes } = marks();
    kept.enter("board", 2, "list_cards", undefined);
    kept.enter("board", 3, "no_such_tool", undefined);
    kept.report("board", 2, true);
    kept.report("board", 3, false);
    expect([...found]).toEqual([
      [2, true],
      [3, false],
    ]);
    // The presenter view, which opened later, did not find step 2: the room's window did, so it stands.
    kept.report("board", 2, false);
    // The other way round: found by the second window to answer.
    kept.report("board", 3, true);
    expect(found.get(2)).toBe(true);
    expect(found.get(3)).toBe(true);
    // Kept after the next command and after leaving, for the presenter view and the phone.
    const before = changes();
    kept.commandRan("board", 0);
    kept.left("board");
    expect(found.get(2)).toBe(true);
    expect(changes()).toBe(before);
    // Run again, a step waits for the windows' answer afresh.
    kept.enter("board", 2, "list_cards", undefined);
    expect(found.has(2)).toBe(false);
  });

  it("takes no answer for a step never sent to the windows", () => {
    const { marks: kept, found } = marks();
    kept.report("board", 7, true);
    expect(found.size).toBe(0);
  });

  it("asks the windows once more, drawing nothing new, when Enter is pressed again on a step already marked", () => {
    const { marks: kept, sent } = marks();
    kept.enter("board", 2, "list_cards", undefined);
    kept.enter("board", 2, "list_cards", undefined);
    expect(sent.filter((message) => message.type === "demo-mark")).toHaveLength(2);
    expect(kept.replay("board", "").filter((message) => message.type === "demo-mark")).toHaveLength(1);
  });
});
