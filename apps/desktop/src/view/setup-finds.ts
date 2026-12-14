// Web addresses and one-time codes in what a demo's setup commands print, so the Setup dialog can
// offer them as buttons (demo-setup-dialog.ts).
//
// A login run inside a container cannot open a browser: there is none in there. So `gh auth login`
// prints a code to type and an address to type it at, and `claude` prints a long address and then
// waits for a code pasted back. Copying those by hand off a terminal is slow and easy to get wrong:
// an address of 400 characters wraps over several lines, and a code is read off one screen and
// typed into another. Picking them out of the output lets the dialog open the address in the
// presenter's own browser, outside the container, and put the code on the clipboard.
//
// This reads the raw text the terminal is sent, not what it draws: a long address arrives whole,
// before the terminal wraps it. Colours and other terminal codes are taken out first, since a
// program often colours the code it prints. A link a program marks as one (the OSC 8 code) keeps
// its address, which can differ from the words shown for it.

/** What was found: the addresses and codes, each once, in the order they first appeared. */
export interface SetupFinds {
  links: string[];
  codes: string[];
}

/**
 * Terminal codes that are not text: colours and cursor moves (`ESC [ … letter`), titles and links
 * (`ESC ] … BEL` or `ESC ] … ESC \`), and the two-character ones (`ESC =`, say).
 */
// eslint-disable-next-line no-control-regex
const TERMINAL_CODES = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;

/** The text of terminal output, without its terminal codes. Carriage returns become line ends. */
export function plainText(output: string): string {
  return output.replace(TERMINAL_CODES, "").replace(/\r\n?/g, "\n");
}

/**
 * A web address: http or https, up to the first space or quote. A full stop, comma, colon or
 * closing bracket at its end is left off, since that is the sentence's ("open
 * https://github.com/login/device.").
 */
const LINK = /https?:\/\/[^\s"'<>`]+/g;
const TRAILING = /[.,;:!?)\]}]+$/;

/**
 * A one-time code: right after the word "code" (and a colon, or "is"), four or more capital
 * letters and digits, in groups joined by hyphens, such as GitHub's `4B2C-8D1E`. It must have a
 * letter or a hyphen in it, so "exited with code 1234" is not taken for one. Capitals only, so a
 * word that follows "code" is never one.
 */
const CODE = /\b[Cc]ode\b[:\s]*(?:is\s+)?([A-Z0-9]{4,}(?:-[A-Z0-9]{3,})*)\b/g;

/** A link's start or end as a program marks it: `ESC ] 8 ; params ; address`, then BEL or `ESC \`. */
// eslint-disable-next-line no-control-regex
const MARKED_LINK = /\x1b\]8;[^;\x07\x1b]*;([^\x07\x1b]*)(?:\x07|\x1b\\)/g;

/** The web addresses and one-time codes in a terminal's raw output. */
export function findIn(output: string): SetupFinds {
  const text = plainText(output.replace(MARKED_LINK, (_marked, link: string) => (link === "" ? "" : ` ${link} `)));
  const links: string[] = [];
  for (const match of text.matchAll(LINK)) {
    const link = match[0].replace(TRAILING, "");
    if (!links.includes(link)) links.push(link);
  }
  const codes: string[] = [];
  for (const match of text.matchAll(CODE)) {
    const code = match[1] ?? "";
    if (/[A-Z-]/.test(code) && !codes.includes(code)) codes.push(code);
  }
  return { links, codes };
}

/** An address as a button shows it: without `https://`, and cut short with … past `length` characters. */
export function shortLink(link: string, length = 48): string {
  const shown = link.replace(/^https?:\/\//, "");
  return shown.length <= length ? shown : `${shown.slice(0, length - 1)}…`;
}
