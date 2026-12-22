import { describe, expect, it } from "vitest"

import { oxlintFindingsOf } from "../findings.mjs"

describe("import policy", () => {
  const importing = (specifier) => `import * as m from "${specifier}"\nexport const v = m\n`
  const herdr = importing("@vibest/herdr-sdk")
  const bun = importing("bun:sqlite")
  const core = importing("@vibest/core/x")
  const scoped = (files) => oxlintFindingsOf(files, { scoped: true })
  const each = (files, source) => Object.fromEntries(files.map((file) => [file, source]))
  const expected = (files, findings) => Object.fromEntries(files.map((file) => [file, findings(file)]))
  const refused = ["1 eslint(no-restricted-imports)"]
  const outside = ["1 vibest(package-imports)"]
  const sources = ["a.ts", "bun.ts", "a.bun.ts", "platform/a.ts"]

  it("neutral packages refuse herdr and Bun; bun.ts, *.bun.ts and platform/ accept Bun but not herdr", () => {
    const files = sources.map((file) => `packages/core/src/${file}`)
    expect(scoped(each(files, herdr))).toEqual(expected(files, () => outside))
    expect(scoped(each(files, bun))).toEqual(
      expected(files, (file) =>
        file.endsWith("/src/a.ts")
          ? ["1 eslint(no-restricted-imports)", "1 vibest(core-no-node)"]
          : ["1 vibest(core-no-node)"],
      ),
    )
  })

  it.each(["harness-claude", "plugin-harnesses", "runtime-herdr", "runtime-herdr-core"])(
    "%s refuses @vibest/core and Bun; bun.ts, *.bun.ts and platform/ accept only Bun",
    (root) => {
      const files = sources.map((file) => `packages/${root}/src/${file}`)
      expect(scoped(each(files, core))).toEqual(expected(files, () => outside))
      expect(scoped(each(files, bun))).toEqual(expected(files, (file) => (file.endsWith("/src/a.ts") ? refused : [])))
    },
  )

  it("the herdr SDKs and tools/verify refuse Bun outside bun.ts, *.bun.ts and platform/", () => {
    expect(
      scoped(
        each(
          [
            "packages/herdr-sdk/src/bun.ts",
            "packages/herdr-core-sdk/src/platform/a.ts",
            "packages/herdr-sdk/src/a.ts",
            "tools/verify/src/a.ts",
          ],
          bun,
        ),
      ),
    ).toEqual({
      "packages/herdr-sdk/src/bun.ts": [],
      "packages/herdr-core-sdk/src/platform/a.ts": [],
      "packages/herdr-sdk/src/a.ts": refused,
      "tools/verify/src/a.ts": refused,
    })
  })

  it("vibestd accepts Bun in its bun.ts and *.bun.ts files only", () => {
    expect(
      scoped({ "packages/cli/src/vibestd/sqlite.bun.ts": bun, "packages/cli/src/vibestd/host-kind.ts": bun }),
    ).toEqual({ "packages/cli/src/vibestd/sqlite.bun.ts": [], "packages/cli/src/vibestd/host-kind.ts": refused })
  })

  it("util refuses every workspace package and Bun", () => {
    expect(
      scoped({ "packages/util/src/schema.ts": importing("@vibest/schema/id"), "packages/util/src/bun-sqlite.ts": bun }),
    ).toEqual({ "packages/util/src/schema.ts": outside, "packages/util/src/bun-sqlite.ts": refused })
  })

  it("mcp imports only @vibest/util, @vibest/schema, and @vibest/core and refuses server and Bun", () => {
    expect(
      scoped({
        "packages/mcp/src/schema.ts": importing("@vibest/schema/mcp"),
        "packages/mcp/src/util.ts": importing("@vibest/util/keyed-mutex"),
        "packages/mcp/src/core.ts": core,
        "packages/mcp/src/server.ts": importing("@vibest/server/server"),
        "packages/mcp/src/sqlite.ts": bun,
      }),
    ).toEqual({
      "packages/mcp/src/schema.ts": [],
      "packages/mcp/src/util.ts": [],
      "packages/mcp/src/core.ts": [],
      "packages/mcp/src/server.ts": outside,
      "packages/mcp/src/sqlite.ts": refused,
    })
  })

  it("codemode imports only @vibest/util and @vibest/schema and refuses core and Bun", () => {
    expect(
      scoped({
        "packages/codemode/src/schema.ts": importing("@vibest/schema/codemode"),
        "packages/codemode/src/util.ts": importing("@vibest/util/layer-node"),
        "packages/codemode/src/core.ts": core,
        "packages/codemode/src/sqlite.ts": bun,
      }),
    ).toEqual({
      "packages/codemode/src/schema.ts": [],
      "packages/codemode/src/util.ts": [],
      "packages/codemode/src/core.ts": outside,
      "packages/codemode/src/sqlite.ts": refused,
    })
  })

  it("the CLI refuses @vibest/core and herdr in every source file", () => {
    expect(
      scoped({
        "packages/cli/src/core.ts": core,
        "packages/cli/src/herdr.ts": herdr,
        "packages/cli/src/commands/handlers/a.ts": core,
      }),
    ).toEqual({
      "packages/cli/src/core.ts": outside,
      "packages/cli/src/herdr.ts": outside,
      "packages/cli/src/commands/handlers/a.ts": outside,
    })
  })

  it("database migrations allow only effect, @vibest/schema/*, ../migration.ts, and local helpers", () => {
    const allowed = ["effect", "effect/sql", "@vibest/schema/id", "../migration.ts", "./rewrite.ts"]

    const blocked = [
      "../database.ts",
      "../bus.ts",
      "../../session/store.ts",
      "./../database.ts",
      "../effect",
      "bun:sqlite",
      "@effect/platform-bun",
      "@vibest/util/id",
    ]

    const migration = (specifier) =>
      `packages/core/src/database/migration/fixture-${[...allowed, ...blocked].indexOf(specifier)}.ts`

    const files = Object.fromEntries(
      [...allowed, ...blocked].map((specifier) => [migration(specifier), importing(specifier)]),
    )

    expect(scoped(files)).toEqual(
      Object.fromEntries([
        ...allowed.map((specifier) => [migration(specifier), []]),
        ...blocked.map((specifier) => [
          migration(specifier),
          specifier === "bun:sqlite" ? ["1 eslint(no-restricted-imports)", "1 vibest(core-no-node)"] : refused,
        ]),
      ]),
    )
  })

  it("a database migration takes DatabaseOpenFailed from ../schema.sql.ts, never a table definition", () => {
    const taking = (name) => `import { ${name} } from "../schema.sql.ts"\nexport const v = ${name}\n`

    expect(
      scoped({
        "packages/core/src/database/migration/error.ts": taking("DatabaseOpenFailed"),
        "packages/core/src/database/migration/table.ts": taking("PROJECTION_SCHEMA"),
      }),
    ).toEqual({
      "packages/core/src/database/migration/error.ts": [],
      "packages/core/src/database/migration/table.ts": refused,
    })
  })
})
