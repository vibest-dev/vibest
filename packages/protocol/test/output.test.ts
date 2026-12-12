import { describe, expect, it } from "@effect/vitest"
import { Output } from "@vibest/protocol/output"

describe("Output", () => {
  it("states a record keyed by a pattern as a map of its values", () => {
    expect(Output.ofApi().get("session.status")?.type).toContain(
      "type SessionStatuses = {\n  [key: string]: SessionStatus;\n}",
    )
  })
})
