import { describe, expect, it } from "vitest"

import { oxlintFindings } from "../findings.mjs"

describe("id-suffix", () => {
  it("reports an ID suffix on a field, a type member or a route parameter in the contract, and nowhere else", () => {
    const source = `export const a = { sessionID: 1, "projectID": 2, sessionId: 3, ID: 4 }
export type B = { readonly harnessID: string; readonly harnessId: string }
export const c = "/api/credential/:credentialID"
export const d = "/api/credential/:credentialId"
`

    expect(oxlintFindings(source, "packages/protocol/src/groups/a.ts")).toEqual([
      "1 vibest(id-suffix)",
      "1 vibest(id-suffix)",
      "2 vibest(id-suffix)",
      "3 vibest(id-suffix)",
    ])
    expect(oxlintFindings(source, "packages/schema/src/a.ts")).toHaveLength(4)
    expect(oxlintFindings(source, "packages/core/src/a.ts")).toEqual([])
  })
})
