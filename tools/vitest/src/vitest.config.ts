import path from "node:path"

import { searchForWorkspaceRoot } from "vite"
import { defineConfig } from "vitest/config"

export default defineConfig({
  root: searchForWorkspaceRoot(import.meta.dirname),
  ssr: { resolve: { conditions: ["bun", "import", "default"] } },
  test: {
    globalSetup: [path.join(import.meta.dirname, "vitest.globalSetup.ts")],
    reporters: ["default", path.join(import.meta.dirname, "failed-tests.ts")],
    setupFiles: [path.join(import.meta.dirname, "vitest.setup.ts")],
    include: [
      "packages/*/test/**/*.test.ts",
      "tools/eval/test/**/*.test.ts",
      "tools/oxlint/**/*.test.mjs",
      "apps/vibest-herdr-app-layout/*.test.ts",
      "apps/vibest-herdr-app-layout/src/mods/*/*.test.ts",
      "apps/vibest-herdr-app-layout/src/shared/*.test.ts",
    ],
    fileParallelism: true,
    maxConcurrency: 8,
    testTimeout: 30_000,
  },
})
