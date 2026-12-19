import { describe, expect, it } from "vitest"

import { oxlintFindings } from "../findings.mjs"

describe("path-verb", () => {
  it("reports a verb segment in an /api/ path of the contract", () => {
    const source = `export const a = "/api/project/list"
export const b = "/api/session/:sessionId/get"
export const c = "/api/project"
export const d = "/api/session/:sessionId/send"
export const e = "list"
export const f = "/api/fs/find"
`

    expect(oxlintFindings(source, "packages/protocol/src/groups/a.ts")).toEqual([
      "1 vibest(path-verb)",
      "2 vibest(path-verb)",
    ])
    expect(oxlintFindings(source, "packages/core/src/a.ts")).toEqual([])
  })
})
