import { describe, expect, it } from "vitest"

import { oxlintFindings } from "../findings.mjs"

const cuts = `export const a = (s: string) => s.slice(0, PREVIEW_MAX)
export const b = (s: string) => s.substring(0, LIMIT)
export const c = (s: string) => s.substr(0, MAX_BYTES)
export const d = (s: string) => s.slice(-TAIL_CHARS)
export const e = (xs: string[]) => xs.slice(0, CHANGED_LIMIT)
export const f = (s: string, n: number) => s.slice(0, n)
export const g = (s: string) => s.slice(PREFIX.length)
`

describe("no-silent-cut", () => {
  it("reports slice, substring and substr at a named limit in a package that builds caller-facing text", () => {
    expect(oxlintFindings(cuts, "packages/core/src/x.ts")).toEqual([
      "1 vibest(no-silent-cut)",
      "2 vibest(no-silent-cut)",
      "3 vibest(no-silent-cut)",
      "4 vibest(no-silent-cut)",
      "5 vibest(no-silent-cut)",
    ])
    expect(oxlintFindings(cuts, "apps/vibest-herdr-app-layout/src/mods/x.ts")).toHaveLength(5)
  })

  it("allows the helper and the spill, tests, and packages outside the scope", () => {
    expect(oxlintFindings(cuts, "packages/schema/src/text.ts")).toEqual([])
    expect(oxlintFindings(cuts, "packages/core/src/tool-output.ts")).toEqual([])
    expect(oxlintFindings(cuts, "packages/core/src/spill.ts")).toEqual([])
    expect(oxlintFindings(cuts, "packages/core/test/x.test.ts")).toEqual([])
    expect(oxlintFindings(cuts, "packages/util/src/x.ts")).toEqual([])
  })
})
