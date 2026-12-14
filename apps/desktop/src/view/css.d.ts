// The page imports style sheets (xterm.js's own), which Vite adds to the page when it builds it.
// This tells TypeScript such an import gives nothing to use.
declare module "*.css";
