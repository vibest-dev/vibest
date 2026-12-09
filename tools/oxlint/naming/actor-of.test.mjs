import { describe, expect, it } from "vitest"

import { oxlintFindings } from "../findings.mjs"

describe("actor-of", () => {
  it("reports a session or user actor built in vibestd outside actorOf", () => {
    const source = `export const a = { type: "agent", session: "s" }
export const b = { type: "user" }
export const c = { type: "session", sessionId: "s" }
export const d = { type: "vibest" }
export const e = { type: "plugin", plugin: "p" }
export const f = { type: "agent" as const, ...x }
export const g = { type: "user" satisfies string }
export const h = { type: "vibest" as const }
`

    expect(oxlintFindings(source, "packages/server/src/handlers/issue.ts")).toEqual([
      "1 vibest(actor-of)",
      "2 vibest(actor-of)",
      "3 vibest(actor-of)",
      "6 vibest(actor-of)",
      "7 vibest(actor-of)",
    ])
    expect(oxlintFindings(source, "packages/server/src/handlers/caller.ts")).toEqual([])
    expect(oxlintFindings(source, "packages/core/src/a.ts")).toEqual([])
  })
})
