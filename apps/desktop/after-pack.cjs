// electron-builder runs this after laying out the app and before making the AppImage: it puts in
// the node-pty build compiled against an old C library (src/pty-for-appimage.ts says why) in place
// of the one compiled for this machine. CommonJS, because electron-builder loads its hooks so.
const fs = require("node:fs");
const path = require("node:path");

/** @param {{ appOutDir: string }} context electron-builder's description of the laid-out app */
exports.default = function afterPack(context) {
  const built = path.join(__dirname, "dist", "pty", "pty.node");
  if (!fs.existsSync(built)) throw new Error(`${built} is missing: run src/pty-for-appimage.ts first (pnpm appimage does).`);
  const target = path.join(context.appOutDir, "resources", "app.asar.unpacked", "node_modules", "node-pty", "build", "Release", "pty.node");
  if (!fs.existsSync(target)) throw new Error(`node-pty is not where it should be in the package: ${target}`);
  fs.copyFileSync(built, target);
};
