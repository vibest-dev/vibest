import { describe, expect, it } from "vitest"

import { oxlintFindings } from "../findings.mjs"

describe("no-src-tests", () => {
  it("forbids *.test.ts inside packages/*/src/** and allows them under packages/*/test/**", () => {
    const source = `export const ok = true\n`
    expect(oxlintFindings(source, "packages/core/src/plugin/registry.test.ts")).toEqual(["1 vibest(no-src-tests)"])
    expect(oxlintFindings(source, "packages/cli/src/foo.test.ts")).toEqual(["1 vibest(no-src-tests)"])
    expect(oxlintFindings(source, "packages/core/test/plugin/registry.test.ts")).toEqual([])
  })
})
