import { describe, expect, it } from "vitest"

import { oxlintFindingsOf } from "../findings.mjs"

describe("path-verb", () => {
  it("reports a verb segment in an /api/ path of the contract", () => {
    const source = `export const a = "/api/project/list"
export const b = "/api/session/:sessionId/get"
export const c = "/api/project"
export const d = "/api/session/:sessionId/send"
export const e = "list"
export const f = "/api/fs/find"
`

    expect(
      oxlintFindingsOf({
        "packages/protocol/src/groups/a.ts": source,
        "packages/core/src/a.ts": source,
      }),
    ).toEqual({
      "packages/protocol/src/groups/a.ts": ["1 vibest(path-verb)", "2 vibest(path-verb)"],
      "packages/core/src/a.ts": [],
    })
  })
})
