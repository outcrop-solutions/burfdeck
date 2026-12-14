// Compiles node-pty's native part for the AppImage, in a container with an old C library, so the
// AppImage runs on the Linux machines people actually have (issue 54).
//
// Why: compiled code needs a system C library (glibc) at least as new as the one it was compiled
// against. node-pty compiles itself when installed, against the machine it is installed on, and a
// rolling-release distribution's glibc is newer than most people's: compiled on one with glibc
// 2.44, the AppImage would not start its terminal on Ubuntu 24.04, which has 2.39. Electron
// itself is built to run on glibc 2.31 and later, so node-pty is compiled in Debian 11, which has
// glibc 2.31, and the AppImage runs anywhere Electron does.
//
// This needs Docker. The result, dist/pty/pty.node, replaces the installed build inside the
// package (after-pack.cjs); the installed one, which the tests and `pnpm app` use, is untouched.
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const IMAGE = "node:22-bullseye";

export async function buildPtyForAppImage(): Promise<string> {
  try {
    execFileSync("docker", ["version"], { stdio: "ignore" });
  } catch {
    throw new Error("Packaging the AppImage needs Docker, to compile node-pty against an old C library (src/pty-for-appimage.ts says why).");
  }
  const source = dirname(createRequire(import.meta.url).resolve("node-pty/package.json"));
  const work = await mkdtemp(join(tmpdir(), "burfdeck-pty-"));
  try {
    // A copy, without the build made for this machine, so the container starts clean. The headers
    // node-pty compiles against (node-addon-api) sit beside it in pnpm's store, not inside it, so
    // they are copied in where the compiler looks.
    await cp(source, work, { recursive: true, dereference: true, filter: (path) => !path.includes(`${source}/build`) });
    const headers = dirname(createRequire(join(source, "package.json")).resolve("node-addon-api/package.json"));
    await cp(headers, join(work, "node_modules", "node-addon-api"), { recursive: true, dereference: true });
    execFileSync("docker", ["run", "--rm", "--user", `${process.getuid?.() ?? 0}:${process.getgid?.() ?? 0}`, "-e", "HOME=/tmp", "-v", `${work}:/pty`, "-w", "/pty", IMAGE, "sh", "-c", "npx --yes node-gyp@11 rebuild >/dev/null"], {
      stdio: "inherit",
    });
    const out = join(root, "dist", "pty");
    await mkdir(out, { recursive: true });
    await cp(join(work, "build", "Release", "pty.node"), join(out, "pty.node"));
    return join(out, "pty.node");
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(`Compiled node-pty for the AppImage: ${await buildPtyForAppImage()}`);
