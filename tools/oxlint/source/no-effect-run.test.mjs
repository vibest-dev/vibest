import { describe, expect, it } from "vitest"

import { oxlintFindings } from "../findings.mjs"

describe("no-effect-run", () => {
  it("package source refuses every Effect runner", () => {
    const source = `import { Effect } from "effect"
export const a = Effect.runSync(Effect.void)
export const b = Effect.runPromise(Effect.void)
export const c = Effect.runFork(Effect.void)
export const d = Effect.runSyncExit(Effect.void)
export const e = Effect.runPromiseExit(Effect.void)
export const f = Effect.runForkWith
export const g = Effect.runPromiseExitWith
export const h = Effect.succeed(1)
`

    expect(oxlintFindings(source, "packages/core/src/a.ts")).toEqual([
      "2 vibest(no-effect-run)",
      "3 vibest(no-effect-run)",
      "4 vibest(no-effect-run)",
      "5 vibest(no-effect-run)",
      "6 vibest(no-effect-run)",
      "7 vibest(no-effect-run)",
      "8 vibest(no-effect-run)",
    ])
    expect(
      oxlintFindings(`import { runSync } from "effect/Effect"\nexport const a = runSync\n`, "packages/server/src/a.ts"),
    ).toEqual(["1 vibest(no-effect-run)"])
  })

  it("entry points and tests may run an effect", () => {
    const source = `import { Effect } from "effect"\nexport const a = Effect.runPromise(Effect.void)\n`

    for (const file of [
      "packages/cli/src/vibestd/main.ts",
      "packages/harness-pi/src/pi.ts",
      "packages/plugin/src/public/adapter.ts",
      "packages/core/test/a.test.ts",
      "e2e/src/a.ts",
    ])
      expect(oxlintFindings(source, file)).toEqual([])
  })
})
