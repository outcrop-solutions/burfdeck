// One ESLint configuration for every TypeScript package in the repository.
//
// The TypeScript rules are the "type-checked" set: they read the types, not just the text,
// so they catch things like a promise that is never awaited. That needs each file to belong
// to a TypeScript project. The package files do; the two configuration files at the root, and
// the desktop app's packaging hook (after-pack.cjs, loaded by electron-builder rather than built),
// do not, so they are allowed in through `allowDefaultProject` and checked against
// tsconfig.tools.json, which gives them Node's types.
import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig(
  {
    // Build output, the Lua plugin, the Android app (Kotlin, built by Gradle into its own build
    // folders), and the sample project are not TypeScript sources.
    ignores: ["**/dist/**", "**/node_modules/**", "packages/nvim/**", "apps/android/**", "examples/**"],
  },
  js.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ["eslint.config.js", "vitest.config.ts", "apps/desktop/after-pack.cjs"],
          defaultProject: "tsconfig.tools.json",
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    // The packaging hook is CommonJS, as electron-builder loads it, with Node's CommonJS names.
    files: ["apps/desktop/after-pack.cjs"],
    languageOptions: { sourceType: "commonjs", globals: { require: "readonly", exports: "writable", __dirname: "readonly" } },
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
  {
    // `format` runs in Chromium as well as Node, so its code may not use Node: a page read in
    // the server and the same page read in the engine must go through the same code, and the
    // engine has no Node. Its tests run in Node and may (they read files from disk).
    files: ["packages/format/src/**/*.ts"],
    ignores: ["**/*.test.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "^node:",
              message: "format also runs in Chromium, which has no Node. Pass data in instead.",
            },
          ],
          paths: ["fs", "fs/promises", "path", "os", "process", "buffer", "url", "child_process"].map(
            (name) => ({
              name,
              message: "format also runs in Chromium, which has no Node. Pass data in instead.",
            }),
          ),
        },
      ],
      "no-restricted-globals": [
        "error",
        ...["process", "Buffer", "__dirname", "__filename", "require", "global"].map((name) => ({
          name,
          message: "format also runs in Chromium, which has no Node.",
        })),
      ],
    },
  },
);
