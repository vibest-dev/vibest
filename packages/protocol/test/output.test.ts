import { describe, expect, it } from "@effect/vitest"
import { Output } from "@vibest/protocol/output"
import { SchemaType } from "@vibest/util/schema-type"

describe("Output", () => {
  it("states a record keyed by a pattern as a map of its values", () => {
    const root = Output.document()
    const declared = SchemaType.declareAt(Output.all(root).get("session.status")?.schema, root, Output.COMPONENTS)

    expect(declared === undefined ? undefined : SchemaType.text(declared)).toContain(
      "type SessionStatuses = {\n  [key: string]: SessionStatus;\n}",
    )
  })

  it("states null once for an optional field that may be null", () => {
    const root = Output.document()
    const declared = SchemaType.declareAt(Output.all(root).get("session.get")?.schema, root, Output.COMPONENTS)

    expect(declared === undefined ? undefined : SchemaType.text(declared)).toContain("variant?: string | null;")
  })
})
