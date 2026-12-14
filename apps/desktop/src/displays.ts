// Which screen each presenting window goes on (issue 161): the audience's full-screen window and
// the presenter view. Kept apart from Electron, as plain data in and out, so the rule can be
// tested without screens; main.ts hands it what Electron's `screen` reports.
//
// The rule follows the author rather than the system's settings. The presenter view goes on the
// screen the author is working on, which is the screen the burfdeck window is on when they press
// P; the audience's window goes on another screen, preferring an external one (a projector, a
// monitor) to a laptop's own panel. Which screen the system calls primary only settles a tie.
//
// The first rule put the presenter view on the primary screen and the audience on any other. On a
// laptop with a monitor, that sent the audience to the laptop whenever the monitor was primary,
// and an author who had set their screens up the other way round got the presenter view on the
// wall. It also leaned on "primary", which a Wayland desktop does not have: Electron there calls
// the first screen it is told about primary.

/** A rectangle in the desktop's coordinates, in its logical pixels. */
export interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A screen as Electron reports it: `bounds` is the whole screen, `internal` a laptop's own panel. */
export interface Display {
  id: number;
  bounds: Area;
  internal: boolean;
}

/** Where the presenting windows go. No `presenter`: one screen, and the audience's window only. */
export interface Placement<D extends Display = Display> {
  audience: D;
  presenter?: D;
}

/** Whether the point (x, y) is on `area`. */
function contains(area: Area, x: number, y: number): boolean {
  return x >= area.x && x < area.x + area.width && y >= area.y && y < area.y + area.height;
}

/**
 * The screen `seen` describes: the burfdeck window's screen as its page sees it, as a point on the
 * screen (the top left corner of the part windows may use) and the screen's size. The screen
 * holding that point, and of that size, is the one; failing a screen of the same size there, the
 * one holding the point; failing that, the only screen of that size. Undefined when none fits,
 * when the desktop reports the two processes' screens differently.
 */
export function displayOf<D extends Display>(displays: readonly D[], seen: Area): D | undefined {
  const holding = displays.filter((display) => contains(display.bounds, seen.x, seen.y));
  const sameSize = (display: D): boolean => display.bounds.width === seen.width && display.bounds.height === seen.height;
  const exact = holding.find(sameSize);
  if (exact !== undefined) return exact;
  if (holding[0] !== undefined) return holding[0];
  const sized = displays.filter(sameSize);
  return sized.length === 1 ? sized[0] : undefined;
}

/**
 * Where the presenting windows go.
 *
 * - `slidesOnly` (Shift P) leaves the presenter view out, and puts the slides on the author's own
 *   screen, or the one `display` names: it is for a quick look at the slides from the desk, not
 *   for a room, so they go where the author is already looking.
 * - `display` (from 1, in the system's order) is the audience's screen, when it names one.
 * - `from` is the screen the author is working on (displayOf). Without it (presenting started
 *   from a terminal), the laptop's own panel stands in for it, else the primary screen.
 * - The audience goes on a screen other than the author's, an external one first. With only one
 *   screen, on that one.
 * - The presenter view goes on the author's screen, or, when the audience was sent there, on
 *   another screen (the laptop's own first). With one screen there is none, unless `presenter`
 *   asks for it anyway (to rehearse), and then it shares the audience's screen.
 */
export function placePresenting<D extends Display>(
  displays: readonly D[],
  primaryId: number,
  options: { display?: number; from?: Area; presenter?: boolean; slidesOnly?: boolean } = {},
): Placement<D> {
  const first = displays[0];
  if (first === undefined) throw new Error("There is no screen to present on.");
  const primary = displays.find((display) => display.id === primaryId) ?? first;
  const author = (options.from === undefined ? undefined : displayOf(displays, options.from)) ?? displays.find((display) => display.internal) ?? primary;
  const others = displays.filter((display) => display.id !== author.id);
  const named = options.display === undefined ? undefined : displays[options.display - 1];
  if (options.slidesOnly === true) return { audience: named ?? author };
  const audience = named ?? others.find((display) => !display.internal) ?? others[0] ?? author;
  const rest = displays.filter((display) => display.id !== audience.id);
  const presenter = audience.id !== author.id ? author : (rest.find((display) => display.internal) ?? rest[0]);
  if (presenter !== undefined) return { audience, presenter };
  return options.presenter === true ? { audience, presenter: audience } : { audience };
}
