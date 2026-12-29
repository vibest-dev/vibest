import { describe, expect, it } from "vitest"

import { oxlintBatch } from "../findings.mjs"

describe("import policy", () => {
  const importing = (specifier) => `import * as m from "${specifier}"\nexport const v = m\n`
  const herdr = importing("@vibest/herdr-sdk")
  const bun = importing("bun:sqlite")
  const core = importing("@vibest/core/x")
  const batch = oxlintBatch({ scoped: true })
  const scoped = (files) => batch.files(files)
  const each = (files, source) => Object.fromEntries(files.map((file) => [file, source]))
  const expected = (files, findings) => Object.fromEntries(files.map((file) => [file, findings(file)]))
  const refused = ["1 eslint(no-restricted-imports)"]
  const outside = ["1 vibest(package-imports)"]
  const sources = ["a.ts", "bun.ts", "a.bun.ts", "platform/a.ts"]

  const neutralFiles = sources.map((file) => `packages/core/src/${file}`)
  const neutralHerdr = scoped(each(neutralFiles, herdr))
  const neutralBun = scoped(each(neutralFiles, bun))

  it("neutral packages refuse herdr and Bun; bun.ts, *.bun.ts and platform/ accept Bun but not herdr", () => {
    expect(neutralHerdr()).toEqual(expected(neutralFiles, () => outside))
    expect(neutralBun()).toEqual(
      expected(neutralFiles, (file) =>
        file.endsWith("/src/a.ts")
          ? ["1 eslint(no-restricted-imports)", "1 vibest(core-no-node)"]
          : ["1 vibest(core-no-node)"],
      ),
    )
  })

  const isolated = ["harness-claude", "plugin-harnesses", "runtime-herdr", "runtime-herdr-core"].map((root) => {
    const files = sources.map((file) => `packages/${root}/src/${file}`)

    return { root, files, withCore: scoped(each(files, core)), withBun: scoped(each(files, bun)) }
  })

  it.each(isolated)(
    "$root refuses @vibest/core and Bun; bun.ts, *.bun.ts and platform/ accept only Bun",
    ({ files, withCore, withBun }) => {
      expect(withCore()).toEqual(expected(files, () => outside))
      expect(withBun()).toEqual(expected(files, (file) => (file.endsWith("/src/a.ts") ? refused : [])))
    },
  )

  const sdkAndVerify = scoped(
    each(
      [
        "packages/herdr-sdk/src/bun.ts",
        "packages/herdr-core-sdk/src/platform/a.ts",
        "packages/herdr-sdk/src/a.ts",
        "tools/verify/src/a.ts",
      ],
      bun,
    ),
  )

  it("the herdr SDKs and tools/verify refuse Bun outside bun.ts, *.bun.ts and platform/", () => {
    expect(sdkAndVerify()).toEqual({
      "packages/herdr-sdk/src/bun.ts": [],
      "packages/herdr-core-sdk/src/platform/a.ts": [],
      "packages/herdr-sdk/src/a.ts": refused,
      "tools/verify/src/a.ts": refused,
    })
  })

  const vibestd = scoped({
    "packages/cli/src/vibestd/sqlite.bun.ts": bun,
    "packages/cli/src/vibestd/host-kind.ts": bun,
  })

  it("vibestd accepts Bun in its bun.ts and *.bun.ts files only", () => {
    expect(vibestd()).toEqual({
      "packages/cli/src/vibestd/sqlite.bun.ts": [],
      "packages/cli/src/vibestd/host-kind.ts": refused,
    })
  })

  const util = scoped({
    "packages/util/src/schema.ts": importing("@vibest/schema/id"),
    "packages/util/src/bun-sqlite.ts": bun,
  })

  it("util refuses every workspace package and Bun", () => {
    expect(util()).toEqual({ "packages/util/src/schema.ts": outside, "packages/util/src/bun-sqlite.ts": refused })
  })

  const mcp = scoped({
    "packages/mcp/src/schema.ts": importing("@vibest/schema/mcp"),
    "packages/mcp/src/util.ts": importing("@vibest/util/keyed-mutex"),
    "packages/mcp/src/core.ts": core,
    "packages/mcp/src/server.ts": importing("@vibest/server/server"),
    "packages/mcp/src/sqlite.ts": bun,
  })

  it("mcp imports only @vibest/util, @vibest/schema, and @vibest/core and refuses server and Bun", () => {
    expect(mcp()).toEqual({
      "packages/mcp/src/schema.ts": [],
      "packages/mcp/src/util.ts": [],
      "packages/mcp/src/core.ts": [],
      "packages/mcp/src/server.ts": outside,
      "packages/mcp/src/sqlite.ts": refused,
    })
  })

  const codemode = scoped({
    "packages/codemode/src/schema.ts": importing("@vibest/schema/codemode"),
    "packages/codemode/src/util.ts": importing("@vibest/util/layer-node"),
    "packages/codemode/src/core.ts": core,
    "packages/codemode/src/sqlite.ts": bun,
  })

  it("codemode imports only @vibest/util and @vibest/schema and refuses core and Bun", () => {
    expect(codemode()).toEqual({
      "packages/codemode/src/schema.ts": [],
      "packages/codemode/src/util.ts": [],
      "packages/codemode/src/core.ts": outside,
      "packages/codemode/src/sqlite.ts": refused,
    })
  })

  const cli = scoped({
    "packages/cli/src/core.ts": core,
    "packages/cli/src/herdr.ts": herdr,
    "packages/cli/src/commands/handlers/a.ts": core,
  })

  it("the CLI refuses @vibest/core and herdr in every source file", () => {
    expect(cli()).toEqual({
      "packages/cli/src/core.ts": outside,
      "packages/cli/src/herdr.ts": outside,
      "packages/cli/src/commands/handlers/a.ts": outside,
    })
  })

  const allowedMigrations = ["effect", "effect/sql", "@vibest/schema/id", "../migration.ts", "./rewrite.ts"]

  const blockedMigrations = [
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
    `packages/core/src/database/migration/fixture-${[...allowedMigrations, ...blockedMigrations].indexOf(specifier)}.ts`

  const migrationImports = scoped(
    Object.fromEntries(
      [...allowedMigrations, ...blockedMigrations].map((specifier) => [migration(specifier), importing(specifier)]),
    ),
  )

  it("database migrations allow only effect, @vibest/schema/*, ../migration.ts, and local helpers", () => {
    expect(migrationImports()).toEqual(
      Object.fromEntries([
        ...allowedMigrations.map((specifier) => [migration(specifier), []]),
        ...blockedMigrations.map((specifier) => [
          migration(specifier),
          specifier === "bun:sqlite" ? ["1 eslint(no-restricted-imports)", "1 vibest(core-no-node)"] : refused,
        ]),
      ]),
    )
  })

  const taking = (name) => `import { ${name} } from "../schema.sql.ts"\nexport const v = ${name}\n`

  const migrationSchema = scoped({
    "packages/core/src/database/migration/error.ts": taking("DatabaseOpenFailed"),
    "packages/core/src/database/migration/table.ts": taking("PROJECTION_SCHEMA"),
  })

  it("a database migration takes DatabaseOpenFailed from ../schema.sql.ts, never a table definition", () => {
    expect(migrationSchema()).toEqual({
      "packages/core/src/database/migration/error.ts": [],
      "packages/core/src/database/migration/table.ts": refused,
    })
  })
})
