import { describe, expect, it } from "vitest"

import { oxlintFindingsOf } from "../findings.mjs"

describe("event-reads", () => {
  const core = (name) => `packages/core/src/${name}`

  it("event-reads: only the bus reads the event table and position", () => {
    const source = "export const q = `SELECT * FROM event`\nexport const p = { position: 1 }\n"

    expect(
      oxlintFindingsOf({
        [core("session/store.ts")]: source,
        [core("bus.ts")]: source,
        "packages/core/test/a.test.ts": source,
      }),
    ).toEqual({
      [core("session/store.ts")]: ["1 vibest(event-reads)", "2 vibest(event-reads)"],
      [core("bus.ts")]: [],
      "packages/core/test/a.test.ts": [],
    })
  })
})
