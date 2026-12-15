import { describe, expect, it } from "vitest"

import { oxlintFindings } from "../findings.mjs"

describe("header-name", () => {
  it("reports a header name written outside headers.ts, in every form a header is sent or read", () => {
    const source = `export const a = { "vibest-caller": "user" }
export const b = headers.get("vibest-session-id")
export const c = request.setHeader("vibest-trace", "1")
export const d = ["vibest-harness: grok"]
export const e = \`printf | vibest harness hook "$1" "vibest-harness: agy"\`
export const f = { [CALLER_HEADER]: "user" }
export const g = { mod: "vibest-new-menu" }
export const h = node.id("vibest-context-menu")
export const i = { "x-cli": {} }
export const j = headers.get("x-api-key")
`

    expect(oxlintFindings(source, "packages/server/src/a.ts")).toEqual([
      "1 vibest(header-name)",
      "2 vibest(header-name)",
      "3 vibest(header-name)",
      "4 vibest(header-name)",
      "5 vibest(header-name)",
    ])
    expect(oxlintFindings(source, "apps/vibest-herdr-app-layout/src/a.ts")).toHaveLength(5)
    expect(oxlintFindings(source, "packages/schema/src/headers.ts")).toEqual([])
    expect(oxlintFindings(source, "packages/server/test/a.test.ts")).toEqual([])
  })
})
