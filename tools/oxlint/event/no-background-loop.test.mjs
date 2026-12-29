import { describe, expect, it } from "vitest"

import { oxlintBatch } from "../findings.mjs"

describe("no-background-loop", () => {
  const batch = oxlintBatch()

  const unboundedSource = `import { Effect, Stream } from "effect"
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

  const unbounded = batch.files({
    "packages/server/src/a.ts": unboundedSource,
    "packages/client/src/a.ts": unboundedSource,
  })

  it("no-background-loop: unbounded loops in core and server only", () => {
    expect(unbounded()).toEqual({
      "packages/server/src/a.ts": [
        "10 vibest(no-background-loop)",
        "2 vibest(no-background-loop)",
        "3 vibest(no-background-loop)",
        "4 vibest(no-background-loop)",
        "7 vibest(no-background-loop)",
        "8 vibest(no-background-loop)",
        "9 vibest(no-background-loop)",
      ],
      "packages/client/src/a.ts": [],
    })
  })

  const forever = "export const a = pipe(x, Effect.forever)\n"
  const supervisorOne = batch.file(forever, "packages/core/src/plugin/supervisor.ts")

  const supervisorTwo = batch.file(
    forever + forever.replace("const a", "const b"),
    "packages/core/src/plugin/supervisor.ts",
  )

  it("no-background-loop: the approved file keeps only its one loop", () => {
    expect(supervisorOne()).toEqual([])
    expect(supervisorTwo()).toEqual(["2 vibest(no-background-loop)"])
  })

  const tick = 'export const a = Stream.tick("15 seconds")\n'
  const sseOne = batch.file(tick, "packages/server/src/sse.ts")
  const sseTwo = batch.file(tick + tick.replace("const a", "const b"), "packages/server/src/sse.ts")

  it("no-background-loop: the SSE response keeps one keepalive tick", () => {
    expect(sseOne()).toEqual([])
    expect(sseTwo()).toEqual(["2 vibest(no-background-loop)"])
  })
})
