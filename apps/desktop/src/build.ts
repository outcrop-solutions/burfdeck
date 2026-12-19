// Builds what Electron runs, into dist/app/: main.js (the main process) and view/ (the page the
// engine runs in). `pnpm --filter @burfdeck/desktop build` runs it; so do the app's tests, so they
// never test an old build.
//
// Both are bundled by Vite rather than compiled file by file with tsc (tsc here only checks the
// types, into dist/node/). The page has to be bundled anyway: it runs in the browser, it imports
// the bundled fonts as files, and it uses `format` and the engine from their source, as the
// engine's tests do. The main process is bundled so the app carries everything it needs and does
// not depend on how the workspace's packages were built.
import { copyFile, readFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
// This one import names the .ts file, where every other import in the code names .js. Node runs
// this file itself (`node src/build.ts`, by `pnpm build`), stripping the types as it reads it, and
// Node looks for exactly the file an import names: there is no version.js beside this file, so a
// .js import here stopped `pnpm build` and `pnpm app` with "module not found". The rest of the
// code never meets this, because it is either bundled by Vite or run by Vitest, and both find the
// .ts file behind a .js name. tsc accepts the .ts name because this package's tsconfig.json turns
// on rewriteRelativeImportExtensions, and writes it as .js in its own output (dist/node/). Any
// other file Node runs directly must import its neighbours the same way; the app's tests run the
// build with Node, as `pnpm build` does, so a .js import here fails `pnpm check` (test-setup.ts).
import { buildVersion } from "./version.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repository = join(root, "..", "..");
const alias = {
  "@burfdeck/format": join(repository, "packages", "format", "src", "index.ts"),
  "@burfdeck/engine": join(repository, "packages", "engine", "src", "index.ts"),
};
const out = join(root, "dist", "app");

export async function buildApp(): Promise<void> {
  await rm(out, { recursive: true, force: true });
  await build({
    configFile: false,
    root: join(root, "src", "view"),
    base: "./",
    logLevel: "warn",
    resolve: { alias },
    build: { outDir: join(out, "view"), emptyOutDir: true, target: "chrome140", reportCompressedSize: false },
  });
  await build({
    configFile: false,
    root,
    logLevel: "warn",
    resolve: { alias },
    // node-pty is native code, a compiled file beside its JavaScript, so it is left out of the
    // bundle and shipped as itself (electron-builder.yml). dbus-next, the phone remote's way to
    // BlueZ (src/remote/bluez.ts), asks for two packages only when it can use them, inside a
    // `try`: usocket, a compiled add-on that is never installed (pnpm-workspace.yaml), and x11, for
    // finding the session bus, which burfdeck never uses. Both are left to be asked for at run
    // time, where they are not found and dbus-next does without them.
    ssr: { noExternal: true, external: ["electron", "node-pty", "usocket", "x11"] },
    // burfdeck's version outside a release, which Electron cannot give the app (version.ts).
    define: { __BURFDECK_VERSION__: JSON.stringify(buildVersion(repository)) },
    build: {
      ssr: join(root, "src", "main.ts"),
      outDir: out,
      emptyOutDir: false,
      target: "node22",
      reportCompressedSize: false,
      rollupOptions: { external: ["electron", "node-pty", "usocket", "x11"], output: { entryFileNames: "main.js", format: "es" } },
    },
  });
  // The server (packages/server/src/cli.ts), for the app to run itself when it is started without
  // one: on the no-project screen, and always inside the AppImage, where there is no Node to run
  // `pnpm app` with (main.ts, startOwnServer). It runs in Electron's own runtime as plain Node.
  // It is bundled from its source here, as the main process is, so the app carries it; the app
  // still does not depend on the server as a package (the server depends on the app). ws's two
  // optional speed-ups are left out: it works without them. node-pty, which the server uses for
  // the terminals of a deck's demos, is native code and shipped as itself, as for main.js.
  await build({
    configFile: false,
    root,
    logLevel: "warn",
    resolve: {
      alias: [
        { find: "@burfdeck/format", replacement: alias["@burfdeck/format"] },
        { find: /^@burfdeck\/desktop$/, replacement: join(root, "src", "measure.ts") },
        { find: /^@burfdeck\/desktop\/protocol$/, replacement: join(root, "src", "protocol.ts") },
      ],
    },
    ssr: { noExternal: true, external: ["electron", "bufferutil", "utf-8-validate", "node-pty"] },
    build: {
      ssr: join(repository, "packages", "server", "src", "cli.ts"),
      outDir: out,
      emptyOutDir: false,
      target: "node22",
      reportCompressedSize: false,
      rollupOptions: { external: ["electron", "bufferutil", "utf-8-validate", "node-pty"], output: { entryFileNames: "server.js", format: "es" } },
    },
  });
  // The assistant tools the app serves while it is open (packages/mcp/src/http.ts; assistant.ts
  // says why they are served from the app). Bundled from their source, as the server is, because
  // the tools depend on the app and the app may not depend on them as a package in turn. main.js
  // loads this file when it starts. The deck's server is not in it: inside the app the tools
  // never start a server of their own, and connection.ts only names the server's type.
  //
  // The guides the tools give an assistant (read_guide, packages/mcp/src/guides.ts) are written
  // into the bundle as text. Outside the app the tools read them from the checkout's docs/, but the
  // AppImage has no docs/ folder, and an assistant must be able to read them with no network.
  const guides = {
    authoring: await readFile(join(repository, "docs", "authoring.md"), "utf8"),
    "file-formats": await readFile(join(repository, "docs", "file-formats.md"), "utf8"),
  };
  await build({
    configFile: false,
    root,
    logLevel: "warn",
    resolve: {
      alias: [
        { find: "@burfdeck/format", replacement: alias["@burfdeck/format"] },
        { find: /^@burfdeck\/desktop$/, replacement: join(root, "src", "measure.ts") },
        { find: /^@burfdeck\/desktop\/protocol$/, replacement: join(root, "src", "protocol.ts") },
        { find: /^@burfdeck\/desktop\/assistant$/, replacement: join(root, "src", "assistant.ts") },
      ],
    },
    ssr: { noExternal: true, external: ["electron", "bufferutil", "utf-8-validate"] },
    define: { __BURFDECK_GUIDES__: JSON.stringify(guides) },
    build: {
      ssr: join(repository, "packages", "mcp", "src", "http.ts"),
      outDir: out,
      emptyOutDir: false,
      target: "node22",
      reportCompressedSize: false,
      rollupOptions: { external: ["electron", "bufferutil", "utf-8-validate"], output: { entryFileNames: "assistant.js", format: "es" } },
    },
  });
  // The preload script, for windows with a terminal: CommonJS, because Electron runs preload
  // scripts that way when the page is sandboxed.
  await build({
    configFile: false,
    root,
    logLevel: "warn",
    build: {
      ssr: join(root, "src", "preload.ts"),
      outDir: out,
      emptyOutDir: false,
      target: "node22",
      reportCompressedSize: false,
      rollupOptions: { external: ["electron"], output: { entryFileNames: "preload.cjs", format: "cjs" } },
    },
  });
  // The icon every window shows in the taskbar (main.ts), made from the design by `pnpm icons`.
  // 256 pixels: large enough for any taskbar or window switcher, which scale it down.
  await copyFile(join(root, "build", "icons", "256x256.png"), join(out, "icon.png"));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await buildApp();
