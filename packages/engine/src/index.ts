// Lays out pages and fits their text: places a layout's boxes, measures text, steps sizes down and
// splits pages into screens. Runs only in Chromium, because whether text fits can only be measured
// by the thing that draws it (CLAUDE.md, the four rules).
export { asBlock, asSheet, BLOCK_PICTURE_LEAST, BLOCK_PICTURE_SHARE, drawCanvas, fitBlock, leaveOutEmpty, planGrid, scaleCanvas, takesWholeSheet } from "./grid.js";
export type { BlockFit, DrawnCanvas, Frame, GridPlan } from "./grid.js";

export { applyStep, drawItems, fitFlow, piecesOf, stackHeight } from "./fit.js";
export type { DrawOptions, FitResult, FlowStyles, Piece, StepMeasure } from "./fit.js";
export type { TextStyle } from "./draw.js";

export { drawTitle, fitTitle } from "./title.js";
export type { TitleFit, TitleOptions, TitleProblem, TitleStyle } from "./title.js";

export { splitPage } from "./split.js";
export type { Grouping, Repeat, SplitOptions, SplitResult } from "./split.js";

export { keepTogether, splitItems } from "./keep.js";

export { fitPage, drawScreen } from "./screens.js";
export type { Continuation, ItemProblem, PageOptions, PagePlan, PageProblem, PageStyles, Screen } from "./screens.js";

export { loadStandInFonts, STAND_IN_COLOURS, STAND_IN_FOOTER, STAND_IN_FRAME, STAND_IN_STYLES, standInCanvas, standInStyles } from "./stand-in.js";

export { drawBox, fitBox } from "./boxes.js";
export { picturesDecoded, stillOf } from "./stills.js";
export type { BoxFit, BoxProblem, BoxStyle } from "./boxes.js";

export { drawBackground, drawFooter, paintPalette } from "./chrome.js";
export { blockLabelLookOf, blockPanelLookOf, footerLookOf, loadThemeFonts, pageStylesOf, themedCanvas } from "./theme.js";
export type { FooterLook } from "./chrome.js";

export { drawBlock, drawSheet, headerGap, headerHeight, headerLookOf, onPanel, PANEL_DEFAULTS, stackedHeight, stackSheets, type PanelLook } from "./sheets.js";
export type { HeaderLook, SheetBlock, StackItem } from "./sheets.js";
