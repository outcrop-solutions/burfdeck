// Reads burfdeck's files — pages, and the deck, layout set, layout and theme files — and works
// out what the engine needs from them. Runs in Node (the server) and in Chromium (the engine), so
// the code that reads a page exists once (docs/mvp-plan.md, section 3).
export { boxMarkdown, readPage } from "./page.js";
export type { Box, Item, ItemKind, Page, Problem, Title } from "./page.js";

export {
  BUILD_EFFECTS,
  BULLET_SHAPES,
  CALLOUT_PLACEMENTS,
  MARK_EFFECTS,
  MARK_STYLES,
  MARKS_DEFAULTS,
  marksFor,
  PLACES,
  POINTER_COLOURS,
  TRANSITION_EFFECTS,
  readDeck,
  readLayout,
  readLayoutSet,
  readTheme,
  ROLES,
  SLOTS,
  themeExtends,
  transitionFor,
} from "./files.js";
export type {
  Deck,
  FileProblem,
  FontFile,
  BlockLabelStyle,
  BlockPanelStyle,
  BuildStyle,
  BulletStyle,
  CoreSlot,
  DemoStyle,
  FooterStyle,
  Gaps,
  HeadingStyle,
  TableStyle,
  Insets,
  Layout,
  LayoutBox,
  LayoutOverride,
  LayoutSet,
  Look,
  Marks,
  NumberStyle,
  PointerColour,
  Palette,
  PageType,
  Place,
  Read,
  Role,
  SetSection,
  Slot,
  Style,
  Theme,
  ThemeSource,
  Timing,
  TimingSection,
  TransitionStyle,
  Transitions,
} from "./files.js";

export { bulletLevels, mergeStyles, pageSettingProblems, resolveLayoutInLook, resolvePage, resolvePageType } from "./resolve.js";
export type { ResolvedPageType, StyleProblem } from "./resolve.js";

export { addPageLine, isPageName, newPageText } from "./deck-edit.js";

export { checkPage } from "./checks.js";
export { DEMO_NAME, DEMO_STEP_KINDS, demosOf, readDemo, stepKind, stepsForPage } from "./demo.js";
export type { Demo, DemoAsk, DemoCommand, DemoName, DemoStep, DemoStepKind } from "./demo.js";
export { checkCompatibility } from "./compatibility.js";
export type { Compatibility } from "./compatibility.js";
export type { CheckContext, PageWarning } from "./checks.js";
export { AUDIO_EXTENSIONS, clipPart, mediaFile, mediaKind, onTheWeb, UNPLAYABLE, unplayable, VIDEO_EXTENSIONS, youtubeId } from "./media.js";
