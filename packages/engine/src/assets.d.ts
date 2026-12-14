// Tests import files such as the bundled test font with `?url`, which Vite (under Vitest) turns
// into an address the browser can load. This tells TypeScript what such an import gives.
declare module "*?url" {
  const url: string;
  export default url;
}

// Tests import the sample project's layout files with `?raw`, which Vite turns into the file's
// text, so the pictures are of the very files a deck uses.
declare module "*?raw" {
  const text: string;
  export default text;
}
