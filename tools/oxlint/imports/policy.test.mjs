import { describe, expect, it } from "vitest"

import { oxlintFindings } from "../findings.mjs"

describe("import policy", () => {
  const importing = (specifier) => `import * as m from "${specifier}"\nexport const v = m\n`
  const herdr = importing("@vibest/herdr-sdk")
  const bun = importing("bun:sqlite")
  const core = importing("@vibest/core/x")
  const scopedFindings = (source, file) => oxlintFindings(source, file, { scoped: true })
  const refused = ["1 eslint(no-restricted-imports)"]
  const outside = ["1 vibest(package-imports)"]

  it("neutral packages refuse herdr and Bun; bun.ts, *.bun.ts and platform/ accept Bun but not herdr", () => {
    for (const file of ["a.ts", "bun.ts", "a.bun.ts", "platform/a.ts"]) {
      const path = `packages/core/src/${file}`
      expect(scopedFindings(herdr, path)).toEqual(outside)
      expect(scopedFindings(bun, path)).toEqual(
        file === "a.ts" ? ["1 eslint(no-restricted-imports)", "1 vibest(core-no-node)"] : ["1 vibest(core-no-node)"],
      )
    }
  })

  it.each(["harness-claude", "plugin-harnesses", "runtime-herdr", "runtime-herdr-core"])(
    "%s refuses @vibest/core and Bun; bun.ts, *.bun.ts and platform/ accept only Bun",
    (root) => {
      for (const file of ["a.ts", "bun.ts", "a.bun.ts", "platform/a.ts"]) {
        const path = `packages/${root}/src/${file}`
        expect(scopedFindings(core, path)).toEqual(outside)
        expect(scopedFindings(bun, path)).toEqual(file === "a.ts" ? refused : [])
      }
    },
  )

  it("the herdr SDKs and tools/verify refuse Bun outside bun.ts, *.bun.ts and platform/", () => {
    for (const file of ["packages/herdr-sdk/src/bun.ts", "packages/herdr-core-sdk/src/platform/a.ts"])
      expect(scopedFindings(bun, file)).toEqual([])

    for (const file of ["packages/herdr-sdk/src/a.ts", "tools/verify/src/a.ts"])
      expect(scopedFindings(bun, file)).toEqual(refused)
  })

  it("platform-bun accepts Bun in any source file", () => {
    expect(scopedFindings(bun, "packages/platform-bun/src/helper.ts")).toEqual([])
  })

  it("util refuses every workspace package and Bun", () => {
    expect(scopedFindings(importing("@vibest/schema/id"), "packages/util/src/a.ts")).toEqual(outside)
    expect(scopedFindings(bun, "packages/util/src/a.ts")).toEqual(refused)
  })

  it("mcp imports only @vibest/util, @vibest/schema, and @vibest/core and refuses server and Bun", () => {
    expect(scopedFindings(importing("@vibest/schema/mcp"), "packages/mcp/src/a.ts")).toEqual([])
    expect(scopedFindings(importing("@vibest/util/keyed-mutex"), "packages/mcp/src/a.ts")).toEqual([])
    expect(scopedFindings(core, "packages/mcp/src/a.ts")).toEqual([])
    expect(scopedFindings(importing("@vibest/server/server"), "packages/mcp/src/a.ts")).toEqual(outside)
    expect(scopedFindings(bun, "packages/mcp/src/a.ts")).toEqual(refused)
  })

  it("codemode imports only @vibest/util and @vibest/schema and refuses core and Bun", () => {
    expect(scopedFindings(importing("@vibest/schema/codemode"), "packages/codemode/src/a.ts")).toEqual([])
    expect(scopedFindings(importing("@vibest/util/layer-node"), "packages/codemode/src/a.ts")).toEqual([])
    expect(scopedFindings(core, "packages/codemode/src/a.ts")).toEqual(outside)
    expect(scopedFindings(bun, "packages/codemode/src/a.ts")).toEqual(refused)
  })

  it("the CLI refuses @vibest/core and herdr in every source file", () => {
    expect(scopedFindings(core, "packages/cli/src/a.ts")).toEqual(outside)
    expect(scopedFindings(herdr, "packages/cli/src/a.ts")).toEqual(outside)
    expect(scopedFindings(core, "packages/cli/src/commands/handlers/a.ts")).toEqual(outside)
  })

  it("database migrations allow only effect, @vibest/schema/*, ../migration.ts, ../schema.sql.ts, and local helpers", () => {
    const migration = "packages/core/src/database/migration/fixture.ts"

    for (const allowed of [
      "effect",
      "effect/sql",
      "@vibest/schema/id",
      "../migration.ts",
      "../schema.sql.ts",
      "./rewrite.ts",
    ])
      expect(scopedFindings(importing(allowed), migration)).toEqual([])

    for (const blocked of [
      "../database.ts",
      "../bus.ts",
      "../../session/store.ts",
      "./../database.ts",
      "../effect",
      "bun:sqlite",
      "@effect/platform-bun",
      "@vibest/util/id",
    ])
      expect(scopedFindings(importing(blocked), migration)).toEqual(
        blocked === "bun:sqlite" ? ["1 eslint(no-restricted-imports)", "1 vibest(core-no-node)"] : refused,
      )
  })
})
