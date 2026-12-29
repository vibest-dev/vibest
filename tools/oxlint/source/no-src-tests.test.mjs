import { describe, expect, it } from "vitest"

import { oxlintFindingsOf } from "../findings.mjs"

describe("no-src-tests", () => {
  it("forbids *.test.ts inside packages/*/src/** and allows them under packages/*/test/**", () => {
    const source = `export const ok = true\n`

    expect(
      oxlintFindingsOf({
        "packages/core/src/plugin/registry.test.ts": source,
        "packages/cli/src/foo.test.ts": source,
        "packages/core/test/plugin/registry.test.ts": source,
      }),
    ).toEqual({
      "packages/core/src/plugin/registry.test.ts": ["1 vibest(no-src-tests)"],
      "packages/cli/src/foo.test.ts": ["1 vibest(no-src-tests)"],
      "packages/core/test/plugin/registry.test.ts": [],
    })
  })
})
