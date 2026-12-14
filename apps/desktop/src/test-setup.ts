// Builds the desktop app once, before any test runs (vitest.config.ts, `globalSetup`). The app's
// tests start the built Electron app; building it inside each test file instead let two files
// build at the same moment, and one build deleted the files the other's Electron was loading.
import { buildApp } from "./build.js";

export default async function setup(): Promise<void> {
  await buildApp();
}
