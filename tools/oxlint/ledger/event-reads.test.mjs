import { describe, expect, it } from "vitest"

import { oxlintFindings } from "../findings.mjs"

describe("event-reads", () => {
  const core = (name) => `packages/core/src/${name}`

  it("event-reads: only the bus reads the event table and position", () => {
    const source = "export const q = `SELECT * FROM event`\nexport const p = { position: 1 }\n"
    expect(oxlintFindings(source, core("session/store.ts"))).toEqual(["1 vibest(event-reads)", "2 vibest(event-reads)"])
    expect(oxlintFindings(source, core("bus.ts"))).toEqual([])
    expect(oxlintFindings(source, "packages/core/test/a.test.ts")).toEqual([])
  })
})
