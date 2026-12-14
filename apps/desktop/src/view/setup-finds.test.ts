// Picking web addresses and one-time codes out of a demo's setup output, for the Setup dialog's
// buttons: the logins of GitHub's and Claude's command-line tools, as they print them.
import { describe, expect, it } from "vitest";
import { findIn, plainText, shortLink } from "./setup-finds.js";

describe("a demo's setup output", () => {
  it("gives GitHub's one-time code and the address to type it at, from gh auth login", () => {
    const output = [
      "\x1b[33m!\x1b[0m First copy your one-time code: \x1b[1m4B2C-8D1E\x1b[0m\r\n",
      "Press Enter to open https://github.com/login/device in your browser... \r\n",
    ].join("");
    expect(findIn(output)).toEqual({ links: ["https://github.com/login/device"], codes: ["4B2C-8D1E"] });
  });

  it("gives a long address whole, as it was printed before the terminal wrapped it", () => {
    const link = `https://claude.ai/oauth/authorize?code=true&client_id=9d1c250a&response_type=code&redirect_uri=https%3A%2F%2Fconsole.anthropic.com%2Foauth%2Fcode%2Fcallback&scope=user%3Ainference&state=${"x".repeat(200)}`;
    const output = `Browser didn't open? Use the url below to sign in:\r\n\r\n\x1b[2m${link}\x1b[22m\r\n\r\nPaste code here if prompted > `;
    expect(findIn(output)).toEqual({ links: [link], codes: [] });
  });

  it("leaves off the full stop or bracket that ends the sentence, and gives each address once", () => {
    const text = "Open https://example.com/a. Or (https://example.com/b), or https://example.com/a again.";
    expect(findIn(text).links).toEqual(["https://example.com/a", "https://example.com/b"]);
  });

  it("does not take an exit status or an ordinary word after \"code\" for a one-time code", () => {
    expect(findIn("The command exited with code 1234.\nThe code is ready. Enter the code ABCD1234 to sign in.").codes).toEqual(["ABCD1234"]);
  });

  it("gives the address of a link a program marks as one, not the words shown for it", () => {
    expect(findIn("\x1b]8;id=1;https://claude.ai/oauth/authorize?state=abc\x07Sign in\x1b]8;;\x07\r\n").links).toEqual(["https://claude.ai/oauth/authorize?state=abc"]);
  });

  it("takes out colours, titles and links that are not text", () => {
    expect(plainText("\x1b]0;title\x07\x1b[1;32mok\x1b[0m\x1b]8;;https://a.example\x1b\\link\x1b]8;;\x1b\\\r\n")).toBe("oklink\n");
  });

  it("shortens an address for its button", () => {
    expect(shortLink("https://github.com/login/device")).toBe("github.com/login/device");
    expect(shortLink(`https://claude.ai/oauth/authorize?${"x".repeat(100)}`, 30)).toBe("claude.ai/oauth/authorize?xxx…");
  });
});
