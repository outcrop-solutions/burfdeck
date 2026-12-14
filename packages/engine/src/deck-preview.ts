// Draws every screen of a deck as a picture, so the splits can be looked at without the app:
// `pnpm preview examples/spill-tests`. The pictures and an index.html that flips through them go
// to preview/<deck name>/, which git ignores.
//
// Why this runs as a Vitest browser project and not as a program of its own: the engine can only
// run in Chromium, and the only Chromium in the repository until the Electron window (issue 22)
// is the one the engine's tests use. Running here gives the preview exactly that browser, the
// same viewport and the same fonts, so a picture shows what the tests measure. It is not a test
// and is never run by `pnpm test`: its project exists only when a deck is named
// (vitest.config.ts).
//
// Each page is drawn in the layout its page type names in the deck's theme (or, with no theme
// file, the layout its type names), from the project's files above the deck, and in title-body
// when that layout does not exist. That is the rule the app and the page checks follow too. With a
// theme, pages are drawn in its fonts, sizes, colours and backgrounds, in their page type's look;
// without one, in the engine's stand-in styles.
import { readDeck, readLayout, readPage, readTheme, resolveLayoutInLook, themeExtends, type Layout, type ThemeSource } from "@burfdeck/format";
import { inject, it } from "vitest";
import { commands, page as browserPage } from "vitest/browser";
import { drawScreen, fitPage, loadStandInFonts, picturesDecoded, loadThemeFonts, pageStylesOf, standInCanvas, standInStyles, themedCanvas, type DrawnCanvas, type PageProblem, type PageStyles } from "./index.js";

/** The eight presentation layouts, read from the project above the deck when it has them. */
const LAYOUTS = ["title", "section", "title-body", "two-columns", "text-image", "full-image", "quote", "code"];

declare module "vitest" {
  interface ProvidedContext {
    /** The deck's folder, relative to the repository, as given to `pnpm preview`. */
    previewDeck: string;
  }
}

/** One picture, and what the index says about it. */
interface Shot {
  file: string;
  page: string;
  screen: number;
  screens: number;
  titleSize?: number;
  bodySize: number;
  problems: PageProblem[];
  notes: string[];
}

it("draws every screen of the deck", async () => {
  const deckPath = inject("previewDeck");
  const deckName = deckPath.split("/").at(-1) ?? deckPath;
  const out = `preview/${deckName}`;
  const deck = readDeck(await commands.readFile(`${deckPath}/deck.toml`), `${deckPath}/deck.toml`);
  if (deck.value === undefined) throw new Error(`${deckPath}/deck.toml could not be read: ${deck.problems.map((p) => p.message).join(" ")}`);

  await loadStandInFonts(document);
  document.body.style.margin = "0";

  // The project's layouts: in the folder above the deck, as the sample project has them.
  const layouts: Record<string, Layout> = {};
  const projectFolder = deckPath.split("/").slice(0, -1).join("/");
  for (const layoutName of LAYOUTS) {
    const text = await commands.readFile(`${projectFolder}/layouts/presentation/${layoutName}.toml`).catch(() => undefined);
    const layout = text === undefined ? undefined : readLayout(text, `${layoutName}.toml`, layoutName).value;
    if (layout !== undefined) layouts[layoutName] = layout;
  }
  // The deck's theme, from the same project, if it has one, with the themes it builds on (issue
  // 139), followed as the app follows them: folder by folder, stopping at a missing theme or one
  // already seen. Each file is taken from the nearest folder in the chain that has it.
  const themeFile = (name: string): Promise<string | undefined> => commands.readFile(`${projectFolder}/themes/${name}/theme.toml`).catch(() => undefined);
  const themeText = await themeFile(deck.value.theme);
  const chain = [deck.value.theme];
  const parents: ThemeSource[] = [];
  for (let next = themeText === undefined ? undefined : themeExtends(themeText); next !== undefined && !chain.includes(next); ) {
    const text = await themeFile(next);
    if (text === undefined) break;
    parents.push({ name: next, text, file: `themes/${next}/theme.toml` });
    chain.push(next);
    next = themeExtends(text);
  }
  const theme = themeText === undefined ? undefined : readTheme(themeText, "theme.toml", { name: deck.value.theme, parents }).value;
  const folders = chain.map((name) => `${projectFolder}/themes/${name}`);
  /** A file of the theme, from the nearest folder in its chain that has it. */
  const nearest = async (file: string): Promise<string | undefined> => {
    for (const folder of folders) {
      const found = await fetch(`${location.origin}/${folder}/${file}`, { method: "HEAD" }).then((response) => response.ok, () => false);
      if (found) return `${folder}/${file}`;
    }
    return undefined;
  };
  const fontUrls: Record<string, string> = {};
  for (const font of theme?.fonts ?? []) fontUrls[font.file] = `${location.origin}/${(await nearest(font.file)) ?? `${folders[0] ?? ""}/${font.file}`}`;
  if (theme !== undefined) await loadThemeFonts(document, theme.fonts, (file) => fontUrls[file] ?? file);

  /** How to make a layout's canvas in a look, and its styles: the theme's, or the stand-in's. */
  const inLook = async (layoutName: string, look: string | undefined): Promise<{ make: () => DrawnCanvas; styles: PageStyles }> => {
    const layout = layouts[layoutName];
    const resolved = theme === undefined || layout === undefined ? undefined : resolveLayoutInLook(theme, "presentation", layoutName, look, layouts).value;
    if (resolved === undefined || layout === undefined) return { make: () => standInCanvas(document, layout), styles: standInStyles(layoutName) };
    const backgroundFile = resolved.background === undefined ? undefined : await nearest(resolved.background);
    const background = backgroundFile === undefined ? undefined : await commands.readFile(backgroundFile).catch(() => undefined);
    return { make: () => themedCanvas(document, layout, resolved, background), styles: pageStylesOf(resolved, layout) };
  };

  /** A new canvas, alone on the page, so its picture can be taken. */
  const canvasOf = (make: () => DrawnCanvas): DrawnCanvas => {
    for (const old of document.querySelectorAll("[data-burfdeck='canvas']")) old.remove();
    const drawn = make();
    document.body.append(drawn.canvas);
    return drawn;
  };

  const shots: Shot[] = [];
  for (const [position, name] of deck.value.pages.entries()) {
    const page = readPage(await commands.readFile(`${deckPath}/pages/${name}.md`));
    const pageType = theme?.pageTypes[page.type ?? theme.defaultPageType];
    const wanted = theme === undefined ? page.type : pageType?.layout;
    const layoutName = wanted !== undefined && layouts[wanted] !== undefined ? wanted : "title-body";
    const look = layoutName === wanted ? pageType?.look : undefined;
    const continuesAs = Object.values(layouts[layoutName]?.boxes ?? {}).find((box) => box.flows)?.continuesAs;
    const firstLook = await inLook(layoutName, look);
    const laterLook = continuesAs === undefined || layouts[continuesAs] === undefined ? undefined : await inLook(continuesAs, look);
    const styles = firstLook.styles;
    // A picture's address in a page is relative to the page's file; the test server serves the
    // repository, so the page's folder is a path on it.
    const pagesFolder = `${location.origin}/${deckPath}/pages/`;
    const baseOptions = {
      pictureUrl: (src: string) => new URL(src, pagesFolder).href,
      ...(deck.value.continued === undefined ? {} : { continued: deck.value.continued }),
    };
    // Measured on canvases of the page's layout and, when it continues in another, that one too.
    const first = canvasOf(firstLook.make);
    const later = laterLook?.make();
    if (later !== undefined) document.body.append(later.canvas);
    const continuation = later === undefined || laterLook === undefined ? {} : { continuation: { canvas: later, styles: laterLook.styles } };
    const plan = await fitPage(first, page, styles, { ...baseOptions, ...continuation });

    const notes: string[] = [];
    if (page.type !== undefined && wanted !== layoutName) notes.push(`Drawn as ${layoutName}: the page type "${page.type}" names no layout the project has.`);

    for (const index of plan.screens.keys()) {
      const screenLook = index > 0 && plan.later !== undefined && laterLook !== undefined ? laterLook : firstLook;
      const canvas = canvasOf(screenLook.make);
      drawScreen(canvas, page, styles, plan, index, { ...baseOptions, ...(later === undefined ? {} : { continuation: { canvas, styles: screenLook.styles } }) });
      await picturesDecoded(canvas.canvas);
      const file = `${String(position + 1).padStart(2, "0")}-${name}-${index + 1}.png`;
      // The path is relative to this file: three folders up is the repository.
      await browserPage.screenshot({ element: canvas.canvas, path: `../../../${out}/${file}` });
      shots.push({
        file,
        page: name,
        screen: index + 1,
        screens: plan.screens.length,
        ...(plan.titleStep === undefined ? {} : { titleSize: styles.title.sizes[plan.titleStep] ?? 0 }),
        bodySize: styles.flow.body.sizes[plan.bodyStep] ?? 0,
        // A title problem shows on the first screen; an item's, on the screen that holds the item.
        problems: plan.problems.filter((problem) =>
          problem.code === "title-too-long" ? index === 0 : plan.screens[index]?.items.some((item) => page.body[item]?.line === problem.line) === true,
        ),
        notes,
      });
    }
  }
  await commands.writeFile(`${out}/index.html`, flipbook(deck.value.title, shots));
});

/**
 * A page that shows the pictures one at a time: the arrow keys (or a click on the list) move
 * between them, and beside each is its page, its screen, the sizes chosen and any problem. The
 * pictures' details travel as JSON and are put on the page with textContent, so nothing in a
 * deck's names is ever read as HTML.
 */
function flipbook(title: string, shots: Shot[]): string {
  const data = JSON.stringify({ title, shots }).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Preview</title>
<style>
  body { margin: 0; display: grid; grid-template-columns: 22rem 1fr; height: 100vh; font: 15px/1.4 system-ui, sans-serif; background: #1c1b1f; color: #eee; }
  nav { overflow-y: auto; border-right: 1px solid #333; }
  nav h1 { font-size: 1rem; margin: 1rem; }
  nav button { display: block; width: 100%; text-align: left; padding: 0.35rem 1rem; border: 0; background: none; color: inherit; font: inherit; cursor: pointer; }
  nav button[aria-current] { background: #2f5bff; }
  nav button.problem::after { content: " ⚠"; color: #ffb020; }
  main { display: grid; grid-template-rows: 1fr auto; min-height: 0; padding: 1rem; gap: 1rem; }
  img { width: 100%; height: 100%; object-fit: contain; min-height: 0; }
  #about p { margin: 0.2rem 0; }
  .problem-text { color: #ffb020; }
  .note { color: #aaa; }
</style>
<nav><h1 id="deck"></h1><div id="list"></div></nav>
<main><img id="shot" alt=""><div id="about"></div></main>
<script type="application/json" id="data">${data}</script>
<script>
  const { title, shots } = JSON.parse(document.getElementById("data").textContent);
  document.getElementById("deck").textContent = title;
  const list = document.getElementById("list");
  const buttons = shots.map((shot, index) => {
    const button = document.createElement("button");
    button.textContent = shot.page + (shot.screens > 1 ? " · " + shot.screen + " of " + shot.screens : "");
    if (shot.problems.length > 0) button.className = "problem";
    button.onclick = () => show(index);
    list.append(button);
    return button;
  });
  let current = 0;
  function line(text, className) {
    const p = document.createElement("p");
    p.textContent = text;
    if (className) p.className = className;
    return p;
  }
  function show(index) {
    current = Math.max(0, Math.min(shots.length - 1, index));
    const shot = shots[current];
    document.getElementById("shot").src = shot.file;
    buttons.forEach((button, i) => button.toggleAttribute("aria-current", i === current));
    buttons[current].scrollIntoView({ block: "nearest" });
    const sizes = (shot.titleSize === undefined ? "No title" : "Title " + shot.titleSize + "px") + ", body " + shot.bodySize + "px";
    document.getElementById("about").replaceChildren(
      line(shot.page + ": screen " + shot.screen + " of " + shot.screens + ". " + sizes + "."),
      ...shot.problems.map((problem) => line("Line " + problem.line + ": " + problem.message, "problem-text")),
      ...shot.notes.map((note) => line(note, "note")),
    );
  }
  addEventListener("keydown", (event) => {
    if (event.key === "ArrowRight" || event.key === "ArrowDown" || event.key === " ") { event.preventDefault(); show(current + 1); }
    if (event.key === "ArrowLeft" || event.key === "ArrowUp") { event.preventDefault(); show(current - 1); }
  });
  show(0);
</script>
</html>
`;
}
