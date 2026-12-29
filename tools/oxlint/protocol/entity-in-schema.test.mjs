import { describe, expect, it } from "vitest"

import { oxlintBatch } from "../findings.mjs"

const rule = (code) => code === "vibest(entity-in-schema)"

describe("entity-in-schema", () => {
  const batch = oxlintBatch({ keep: rule })

  const protocolGroup = batch.file(
    `import { Project } from "@vibest/schema/project"
import { HttpApiEndpoint, HttpApiSchema } from "effect/http-api"
import { Schema } from "effect"
import { Local } from "../local.ts"
export const Row = Schema.Struct({ rowId: Schema.String })
export const Either = Schema.Union([Row, Row])
export class Thing extends Schema.Class("Thing")({ a: Schema.String }) {}
export const Wider = Row.mapFields((fields) => fields)
export const SendBody = Schema.Struct({ text: Schema.String })
export const a = HttpApiEndpoint.get("x.list", "/api/x", {
  query: Schema.Struct({ limit: Schema.String }),
  success: Schema.Struct({ rows: Schema.Array(Row) }),
})
export const b = HttpApiEndpoint.get("x.get", "/api/x/:xId", { success: Local })
export const c = HttpApiEndpoint.get("x.one", "/api/x/one", { payload: Project.AddInput, success: Project.Info })
export const d = HttpApiEndpoint.get("x.page", "/api/x/page", { success: Page("XPage", Project.Info) })
export const e = HttpApiEndpoint.get("x.bad", "/api/x/bad", { success: Page("XPage", Local) })
export const f = HttpApiEndpoint.post("x.watch", "/api/x/watch", {
  payload: SendBody,
  success: HttpApiSchema.StreamSse({ data: Local, error: Schema.Union([Row]) }),
})
export const g = HttpApiEndpoint.post("x.go", "/api/x/go", { success: HttpApiSchema.NoContent })
const XPage = Page("XPage", Project.Info)
export const h = HttpApiEndpoint.post("x.text", "/api/x/text", {
  payload: Project.Text.pipe(HttpApiSchema.asText()),
  success: [Project.Info, HttpApiSchema.NoContent, XPage],
})
export const i = HttpApiEndpoint.post("x.mixed", "/api/x/mixed", { payload: Local.pipe(HttpApiSchema.asText()), success: [Project.Info, Local] })
`,
    "packages/protocol/src/groups/x.ts",
  )

  it("reports a shape or request body packages/protocol defines and an answer or body not imported from packages/schema", () => {
    expect(protocolGroup()).toEqual([
      "12 vibest(entity-in-schema)",
      "14 vibest(entity-in-schema)",
      "17 vibest(entity-in-schema)",
      "19 vibest(entity-in-schema)",
      "20 vibest(entity-in-schema)",
      "28 vibest(entity-in-schema)",
      "28 vibest(entity-in-schema)",
      "5 vibest(entity-in-schema)",
      "6 vibest(entity-in-schema)",
      "7 vibest(entity-in-schema)",
      "8 vibest(entity-in-schema)",
      "9 vibest(entity-in-schema)",
    ])
  })

  const envelopeSource = `import { Schema } from "effect"
export const Cursor = Schema.Struct({ next: Schema.String })
`

  const exempt = batch.files({
    "packages/protocol/src/page.ts": envelopeSource,
    "packages/schema/src/x.ts": envelopeSource,
  })

  it("leaves the envelope files and every other package alone", () => {
    expect(exempt()).toEqual({
      "packages/protocol/src/page.ts": [],
      "packages/schema/src/x.ts": [],
    })
  })
})
