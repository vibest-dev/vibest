import { describe, expect, it } from "vitest"

import { oxlintFindings } from "../findings.mjs"

describe("no-payload-sql", () => {
  const core = (name) => `packages/core/src/${name}`

  it("no-payload-sql: json_extract only in the v1 import", () => {
    const source = `export const q = "SELECT json_extract(data, '$.a') FROM x"\n`
    expect(oxlintFindings(source, core("session/store.ts"))).toEqual(["1 vibest(no-payload-sql)"])
    expect(oxlintFindings(source, core("import/v1.ts"))).toEqual([])
  })
})
