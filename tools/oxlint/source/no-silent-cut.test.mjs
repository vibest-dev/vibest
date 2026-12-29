import { describe, expect, it } from "vitest"

import { oxlintBatch } from "../findings.mjs"

const cuts = `export const a = (s: string) => s.slice(0, PREVIEW_MAX)
export const b = (s: string) => s.substring(0, LIMIT)
export const c = (s: string) => s.substr(0, MAX_BYTES)
export const d = (s: string) => s.slice(-TAIL_CHARS)
export const e = (xs: string[]) => xs.slice(0, CHANGED_LIMIT)
export const f = (s: string, n: number) => s.slice(0, n)
export const g = (s: string) => s.slice(PREFIX.length)
`

describe("no-silent-cut", () => {
  const batch = oxlintBatch()

  const reported = batch.files({
    "packages/core/src/x.ts": cuts,
    "apps/vibest-herdr-app-layout/src/mods/x.ts": cuts,
  })

  it("reports slice, substring and substr at a named limit in a package that builds caller-facing text", () => {
    const findings = reported()

    expect(findings["packages/core/src/x.ts"]).toEqual([
      "1 vibest(no-silent-cut)",
      "2 vibest(no-silent-cut)",
      "3 vibest(no-silent-cut)",
      "4 vibest(no-silent-cut)",
      "5 vibest(no-silent-cut)",
    ])
    expect(findings["apps/vibest-herdr-app-layout/src/mods/x.ts"]).toHaveLength(5)
  })

  const allowed = batch.files({
    "packages/schema/src/text.ts": cuts,
    "packages/core/src/tool-output.ts": cuts,
    "packages/core/src/spill.ts": cuts,
    "packages/core/test/x.test.ts": cuts,
    "packages/util/src/x.ts": cuts,
  })

  it("allows the helper and the spill, tests, and packages outside the scope", () => {
    expect(allowed()).toEqual({
      "packages/schema/src/text.ts": [],
      "packages/core/src/tool-output.ts": [],
      "packages/core/src/spill.ts": [],
      "packages/core/test/x.test.ts": [],
      "packages/util/src/x.ts": [],
    })
  })
})
