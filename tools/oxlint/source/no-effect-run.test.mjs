import { describe, expect, it } from "vitest"

import { oxlintBatch } from "../findings.mjs"

describe("no-effect-run", () => {
  const batch = oxlintBatch()

  const runners = batch.files({
    "packages/core/src/a.ts": `import { Effect } from "effect"
export const a = Effect.runSync(Effect.void)
export const b = Effect.runPromise(Effect.void)
export const c = Effect.runFork(Effect.void)
export const d = Effect.runSyncExit(Effect.void)
export const e = Effect.runPromiseExit(Effect.void)
export const f = Effect.runForkWith
export const g = Effect.runPromiseExitWith
export const h = Effect.succeed(1)
`,
    "packages/server/src/a.ts": `import { runSync } from "effect/Effect"\nexport const a = runSync\n`,
  })

  it("package source refuses every Effect runner", () => {
    expect(runners()).toEqual({
      "packages/core/src/a.ts": [
        "2 vibest(no-effect-run)",
        "3 vibest(no-effect-run)",
        "4 vibest(no-effect-run)",
        "5 vibest(no-effect-run)",
        "6 vibest(no-effect-run)",
        "7 vibest(no-effect-run)",
        "8 vibest(no-effect-run)",
      ],
      "packages/server/src/a.ts": ["1 vibest(no-effect-run)"],
    })
  })

  const allowedFiles = [
    "packages/cli/src/vibestd/main.ts",
    "packages/harness-pi/src/pi.ts",
    "packages/plugin/src/public/adapter.ts",
    "packages/core/test/a.test.ts",
    "e2e/src/a.ts",
  ]

  const entrySource = `import { Effect } from "effect"\nexport const a = Effect.runPromise(Effect.void)\n`
  const allowed = batch.files(Object.fromEntries(allowedFiles.map((file) => [file, entrySource])))

  it("entry points and tests may run an effect", () => {
    expect(allowed()).toEqual(Object.fromEntries(allowedFiles.map((file) => [file, []])))
  })
})
