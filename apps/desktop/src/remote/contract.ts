// The phone remote's messages, exactly as docs/remote.md writes them: the contract between the
// burfdeck app on the laptop and the burfdeck remote app on an Android phone, which are built by
// different people at the same time. A change here that changes what goes over the air changes
// docs/remote.md in the same pull request, and the other way round.
//
// These are not the messages burfdeck's own parts pass each other (../protocol.ts). Those change
// with nearly every pull request, and include editing pages, which a phone must never do. The
// remote's service turns one into the other in one place (service.ts and deck-link.ts), so the phone
// app can stay as it is while burfdeck changes around it.
import { marksFor, type Theme } from "@burfdeck/format";
import { POINTER_COLOURS, type LectureTiming, type PageDemo, type PointerColour, type PointerStyle } from "../protocol.js";

/** The version of the contract this burfdeck speaks, in `hello` and `welcome`. */
export const PROTOCOL = 1;

/**
 * The service and its four characteristics. Made at random for burfdeck, and never changed: a
 * phone app built today must find tomorrow's burfdeck by them.
 */
export const SERVICE_UUID = "ee990001-43f7-4db2-b477-f5dcfef8a507";
export const COMMAND_UUID = "ee990002-43f7-4db2-b477-f5dcfef8a507";
export const STATE_UUID = "ee990003-43f7-4db2-b477-f5dcfef8a507";
export const POINTER_UUID = "ee990004-43f7-4db2-b477-f5dcfef8a507";
export const PICTURES_UUID = "ee990005-43f7-4db2-b477-f5dcfef8a507";

/**
 * The smallest MTU Bluetooth Low Energy allows, the size of a link nobody has asked to make
 * bigger. Used until a phone's write tells burfdeck the size its link was given, so that what is
 * sent before then still fits.
 */
export const SMALLEST_MTU = 23;

/** The pictures a phone says it has in `hello`: the set, and which slides of it, as ranges from and to. */
export interface HelloPictures {
  set: string;
  have: [number, number][];
}

/** What the phone writes to Command. */
export type Command =
  | { type: "hello"; protocol: number; app?: string; phone: string; pictures?: HelloPictures }
  | { type: "go"; move: "next" | "previous" }
  | { type: "go"; slide: number }
  | { type: "start-presenting"; slide?: number }
  | { type: "stop-presenting" }
  | { type: "press"; action: string }
  | { type: "pointer-style"; size?: number; trail?: number; colour?: string }
  | { type: "clear-drawing" }
  | { type: "ack"; chunks: number }
  | { type: "picture-again"; slide: number };

/** A demo step as the phone lists it. */
export interface DemoStep {
  number: number;
  kind: "run" | "open" | "show-browser" | "mark" | "mark-page";
  text?: string;
  note?: string;
  ran: boolean;
  found?: boolean;
}

/** The live demo on show, as the phone shows it in place of the slide. */
export interface DemoOnShow {
  name: string;
  title: string;
  browsing: boolean;
  line: number | null;
  total: number;
  before: number;
  after: number;
  steps: DemoStep[];
}

export type DeckState = { type: "deck"; title: string };

export interface SlideState {
  type: "slide";
  slide: number;
  slides: number;
  page: string;
  number: number;
  title: string;
  screen: number;
  screens: number;
  cues: string;
  notes: string;
  demos: PageDemo[];
  /** How many videos V plays on the screen on show, while presenting; 0 otherwise. */
  videos: number;
}

export interface PresentingState {
  type: "presenting";
  presenting: boolean;
  presenterView: boolean;
  blank: boolean;
  build: number | null;
  video: null | { paused: boolean };
  demo: string | null;
}

export type DemoState = { type: "demo"; demo: DemoOnShow | null };
export type TimingState = { type: "timing"; timing: LectureTiming | null };
export type PointerStyleState = { type: "pointer-style" } & PointerStyle;
export type PicturesState = { type: "pictures"; set: string; slides: number; width: number; height: number; format: "jpeg" };

/** The parts of the lecture the phone is told about, each message replacing all it knew of its part. */
export type LectureState = DeckState | SlideState | PresentingState | DemoState | TimingState;

/** What the laptop sends on State. */
export type State =
  | { type: "access"; phone: string; state: "asking" | "refused" }
  | { type: "access"; phone: string; state: "update-phone" | "update-burfdeck"; protocol: number }
  | { type: "welcome"; phone: string; protocol: number; burfdeck: string; computer: string }
  | LectureState
  | PointerStyleState
  | PicturesState
  | { type: "note"; text: string };

/** A presenting state for a deck not being presented: every field false or null, as the contract says. */
export const NOT_PRESENTING: PresentingState = { type: "presenting", presenting: false, presenterView: false, blank: false, build: null, video: null, demo: null };

/**
 * The pointer's look before any phone has chosen one: the size, trail and colour the deck's theme
 * starts it with, from its `[marks]` (docs/file-formats.md, section 5), or burfdeck's defaults for a
 * theme without them. The presenting windows start the dot from the same three settings, so what
 * the phone shows as chosen is what the room sees until the presenter changes it.
 */
export function pointerStyleOf(theme: Theme | undefined): PointerStyle {
  const { size, trail, colour } = marksFor(theme).pointer;
  return { size, trail, colour };
}

/** The look before the deck's theme has been read: burfdeck's defaults. */
export const STARTING_POINTER_STYLE: PointerStyle = pointerStyleOf(undefined);

/**
 * A phone's `pointer-style` laid over the look now: a size or trail out of range is brought into
 * it, and a colour that is not one of the five leaves the colour as it was (docs/remote.md). A field
 * left out, or not a number, leaves that field as it was too, so an older phone that knows fewer
 * fields changes only what it knows.
 */
export function pointerStyleFrom(given: { size?: unknown; trail?: unknown; colour?: unknown }, now: PointerStyle): PointerStyle {
  const clamp = (value: unknown, low: number, high: number, kept: number): number => (typeof value === "number" && Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : kept);
  const colour = typeof given.colour === "string" && (POINTER_COLOURS as readonly string[]).includes(given.colour) ? (given.colour as PointerColour) : now.colour;
  return { size: clamp(given.size, 0, 1, now.size), trail: Math.round(clamp(given.trail, 0, 2000, now.trail)), colour };
}
