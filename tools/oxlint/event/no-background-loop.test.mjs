import { describe, expect, it } from "vitest"

import { oxlintFindings } from "../findings.mjs"

describe("no-background-loop", () => {
  it("no-background-loop: unbounded loops in core and server only", () => {
    const source = `import { Effect, Stream } from "effect"
export const a = Effect.forever(Effect.void)
export const b = setInterval(() => {}, 1)
export const c = Stream.tick("1 second")
export const d = Effect.repeat(Effect.void, { times: 3 })
export const e = Effect.repeat(Effect.void, { until: () => true })
export const f = Effect.repeat(Effect.void, Schedule.spaced("1 second"))
export const g = Effect.schedule(Effect.void, Schedule.spaced("1 second"))
export const h = globalThis.setInterval
export const i = setInterval
`

    expect(oxlintFindings(source, "packages/server/src/a.ts")).toEqual([
      "10 vibest(no-background-loop)",
      "2 vibest(no-background-loop)",
      "3 vibest(no-background-loop)",
      "4 vibest(no-background-loop)",
      "7 vibest(no-background-loop)",
      "8 vibest(no-background-loop)",
      "9 vibest(no-background-loop)",
    ])
    expect(oxlintFindings(source, "packages/client/src/a.ts")).toEqual([])
  })

  it("no-background-loop: the approved file keeps only its one loop", () => {
    const forever = "export const a = pipe(x, Effect.forever)\n"
    expect(oxlintFindings(forever, "packages/core/src/plugin/supervisor.ts")).toEqual([])
    expect(
      oxlintFindings(forever + forever.replace("const a", "const b"), "packages/core/src/plugin/supervisor.ts"),
    ).toEqual(["2 vibest(no-background-loop)"])
  })

  it("no-background-loop: the SSE response keeps one keepalive tick", () => {
    const tick = 'export const a = Stream.tick("15 seconds")\n'
    expect(oxlintFindings(tick, "packages/server/src/sse.ts")).toEqual([])
    expect(oxlintFindings(tick + tick.replace("const a", "const b"), "packages/server/src/sse.ts")).toEqual([
      "2 vibest(no-background-loop)",
    ])
  })
})
