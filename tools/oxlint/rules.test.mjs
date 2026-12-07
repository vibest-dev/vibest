import childProcess from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import url from "node:url"

import { Predicate } from "effect"
import { describe, expect, it } from "vitest"

const root = url.fileURLToPath(new URL("../..", import.meta.url))

const configAt = (dir, rules = {}) => {
  const config = JSON.parse(fs.readFileSync(path.join(root, ".oxlintrc.json"), "utf8"))
  config.rules = { ...config.rules, ...rules }
  const absolute = (specifier) => path.join(root, specifier)
  config.jsPlugins = config.jsPlugins.map((plugin) =>
    Predicate.isString(plugin) ? absolute(plugin) : { ...plugin, specifier: absolute(plugin.specifier) },
  )
  const file = path.join(dir, "oxlintrc.json")
  fs.writeFileSync(file, JSON.stringify(config))

  return file
}

const isAntiSlop = (code) => code.startsWith("anti-slop")

const oxlintFindings = (
  source,
  file = "fixture.ts",
  { scoped = false, rules, keep = (code) => !isAntiSlop(code) } = {},
) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-oxlint-"))

  try {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), source)

    const run = childProcess.spawnSync(
      path.join(root, "node_modules/.bin/oxlint"),
      ["-c", scoped || rules ? configAt(dir, rules) : path.join(root, ".oxlintrc.json"), "-f", "json", dir],
      { encoding: "utf8" },
    )

    return JSON.parse(run.stdout)
      .diagnostics.flatMap((d) => (keep(d.code) ? [`${d.labels[0].span.line} ${d.code}`] : []))
      .sort()
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

describe("node-import-style", () => {
  it("accepts default imports under their canonical names, and type-only imports", () => {
    expect(
      oxlintFindings(`import childProcess from "node:child_process"
import fs from "node:fs"
import fsPromises from "node:fs/promises"
import type { Stats } from "node:fs"
import { type Dirent } from "node:fs"
export type { Stats } from "node:fs"
export { type Stats as FsStats } from "node:fs"
export const all = [childProcess, fs, fsPromises]
export type Used = [Stats, Dirent]
`),
    ).toEqual([])
  })

  it("rejects named and namespace imports", () => {
    expect(
      oxlintFindings(`import { readFileSync } from "node:fs"
import * as path from "node:path"
export const all = [readFileSync, path]
`),
    ).toEqual(["1 vibest(node-import-style)", "2 vibest(node-import-style)"])
  })

  it("rejects ad-hoc names, and the short name for a subpath when its parent is imported too", () => {
    expect(
      oxlintFindings(`import nodePath from "node:path"
import fs from "node:fs"
import fsp from "node:fs/promises"
export const all = [nodePath, fs, fsp]
`),
    ).toEqual(["1 vibest(node-import-style)", "3 vibest(node-import-style)"])
  })

  it("rejects re-exports from builtins", () => {
    expect(
      oxlintFindings(`export { readFileSync } from "node:fs"
export * from "node:path"
`),
    ).toEqual(["1 vibest(node-import-style)", "2 vibest(node-import-style)"])
  })
})

describe("no-restricted-disable", () => {
  it.each([
    "unicorn/prefer-node-protocol",
    "prefer-node-protocol",
    "node/prefer-node-protocol",
    "eslint-plugin-unicorn/prefer-node-protocol",
  ])("refuses disabling %s", (rule) => {
    expect(
      oxlintFindings(`// oxlint-disable-next-line ${rule}
import os from "os"
export const cpus = os.cpus()
`),
    ).toContain("1 vibest(no-restricted-disable)")
  })

  it.each(["eslint/max-lines", "max-lines", "oxc/max-lines"])(
    "refuses disabling %s on a file over the limit",
    (rule) => {
      const body = Array.from({ length: 1001 }, (_, i) => `export const line${i} = ${i}`).join("\n")
      expect(oxlintFindings(`/* oxlint-disable ${rule} */\n${body}\n`)).toContain("1 vibest(no-restricted-disable)")
    },
  )

  it.each(["event-reads", "no-payload-sql", "projector-writes", "no-background-loop", "sql-boundary"])(
    "refuses disabling vibest/%s",
    (rule) => {
      expect(oxlintFindings(`// oxlint-disable-next-line vibest/${rule}\nexport const one = 1\n`)).toContain(
        "1 vibest(no-restricted-disable)",
      )
    },
  )

  it("refuses a blanket disable", () => {
    expect(oxlintFindings(`// eslint-disable\nexport const one = 1\n`)).toEqual(["1 vibest(no-restricted-disable)"])
  })

  it("allows disabling other rules", () => {
    expect(oxlintFindings(`// oxlint-disable-next-line eslint/no-unused-vars -- fixture\nconst unused = 1\n`)).toEqual(
      [],
    )
  })
})

describe("no-comments", () => {
  it("reports line, block and JSDoc comments", () => {
    expect(
      oxlintFindings(`// a line comment
/* a block comment */
/** a JSDoc comment */
export const one = 1 // a trailing comment
`),
    ).toEqual(["1 vibest(no-comments)", "2 vibest(no-comments)", "3 vibest(no-comments)", "4 vibest(no-comments)"])
  })

  it("allows a shebang, TypeScript directives, triple-slash references and lint directives", () => {
    expect(
      oxlintFindings(`#!/usr/bin/env bun
/// <reference types="node" />
// @ts-expect-error the fixture assigns a number to a string
export const name: string = 1
// @ts-ignore
export const other: string = 2
// oxlint-disable-next-line eslint/no-unused-vars -- fixture
const unused = 1
/* oxlint-disable-next-line eslint/no-unused-vars -- fixture */
const unusedToo = 1
/** @ts-expect-error the fixture assigns a number to a string */
export const third: string = 3
`),
    ).toEqual([])
  })

  it("allows oxlint-enable and eslint-enable directives, with or without rules", () => {
    expect(
      oxlintFindings(`/* oxlint-disable eslint/no-unused-vars */
const unused = 1
/* oxlint-enable eslint/no-unused-vars */
// eslint-disable-next-line eslint/no-unused-vars -- fixture
const unusedToo = 1
// eslint-enable
// oxlint-enable
export const one = 1
`),
    ).toEqual([])
  })

  it("still reports a comment that only mentions a directive", () => {
    expect(oxlintFindings(`// remember to oxlint-enable later\nexport const one = 1\n`)).toEqual([
      "1 vibest(no-comments)",
    ])
  })
})

describe("import policy", () => {
  const importing = (specifier) => `import * as m from "${specifier}"\nexport const v = m\n`
  const herdr = importing("@vibest/herdr-sdk")
  const bun = importing("bun:sqlite")
  const core = importing("@vibest/core/x")
  const scopedFindings = (source, file) => oxlintFindings(source, file, { scoped: true })
  const refused = ["1 eslint(no-restricted-imports)"]
  const outside = ["1 vibest(package-imports)"]

  it("core source refuses a node or bun import in every form", () => {
    const banned = ["1 vibest(core-no-node)"]
    const bare = ["1 unicorn(prefer-node-protocol)", "1 vibest(core-no-node)"]

    const cases = [
      [`import fs from "node:fs"\nexport const v = fs\n`, "packages/core/src/a.ts", banned],
      [`import fs from "fs"\nexport const v = fs\n`, "packages/core/src/a.ts", bare],
      [`import fs from "fs/promises"\nexport const v = fs\n`, "packages/core/src/a.ts", bare],
      [
        `declare const require: (id: string) => unknown\nexport const fs = require("node:fs/promises")\n`,
        "packages/core/src/a.ts",
        ["2 vibest(core-no-node)"],
      ],
      [`export type { Dirent } from "fs"\n`, "packages/core/src/a.ts", bare],
      ["export const load = () => import(`node:fs`)\n", "packages/core/src/a.ts", banned],
      [`export type Fs = typeof import("node:fs")\n`, "packages/core/src/a.ts", banned],
      [`import sqlite from "bun:sqlite"\nexport const v = sqlite\n`, "packages/core/src/x.bun.ts", banned],
    ]

    for (const [source, file, expected] of cases) expect(scopedFindings(source, file)).toEqual(expected)

    expect(
      scopedFindings(`import fs from "node:fs"\nexport const v = fs\n`, "packages/platform-bun/src/helper.ts"),
    ).toEqual([])
    expect(scopedFindings(`import fs from "node:fs"\nexport const v = fs\n`, "packages/server/src/a.ts")).toEqual([])
  })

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

describe("ledger access rules", () => {
  const core = (name) => `packages/core/src/${name}`

  it("event-reads: only the bus reads the event table and position", () => {
    const source = "export const q = `SELECT * FROM event`\nexport const p = { position: 1 }\n"
    expect(oxlintFindings(source, core("session/store.ts"))).toEqual(["1 vibest(event-reads)", "2 vibest(event-reads)"])
    expect(oxlintFindings(source, core("bus.ts"))).toEqual([])
    expect(oxlintFindings(source, "packages/core/test/a.test.ts")).toEqual([])
  })

  it("no-payload-sql: json_extract only in the v1 import", () => {
    const source = `export const q = "SELECT json_extract(data, '$.a') FROM x"\n`
    expect(oxlintFindings(source, core("session/store.ts"))).toEqual(["1 vibest(no-payload-sql)"])
    expect(oxlintFindings(source, core("import/v1.ts"))).toEqual([])
  })

  it("projector-writes: statements and builder calls only in the writers", () => {
    const source = `export const a = "INSERT INTO t VALUES (1)"\nexport const b = sql.insert("session")\nexport const c = "UPDATE t SET a = 1"\nexport const d = this.sql.update("t")\n`
    expect(oxlintFindings(source, core("a.ts"))).toEqual([
      "1 vibest(projector-writes)",
      "2 vibest(projector-writes)",
      "3 vibest(projector-writes)",
      "4 vibest(projector-writes)",
    ])
    expect(oxlintFindings(source, core("session/projector.ts"))).toEqual([])
    expect(oxlintFindings(source, core("automation/sql.ts"))).toEqual([])
    expect(oxlintFindings(source, core("automation/store.ts"))).toEqual([
      "1 vibest(projector-writes)",
      "2 vibest(projector-writes)",
      "3 vibest(projector-writes)",
      "4 vibest(projector-writes)",
    ])
  })

  it("projector-writes: database.ts may hold only its one opening write", () => {
    const opening = "export const a = `UPDATE kv SET value = value WHERE key = ''`\n"
    expect(oxlintFindings(opening, core("database/database.ts"))).toEqual([])
    expect(oxlintFindings(opening + opening.replace("const a", "const b"), core("database/database.ts"))).toEqual([
      "2 vibest(projector-writes)",
    ])
    expect(oxlintFindings(`export const a = "DELETE FROM kv"\n`, core("database/database.ts"))).toEqual([
      "1 vibest(projector-writes)",
    ])
  })

  it("sql-boundary: SQL and SqlClient only in database/**, */sql*.ts, */store.ts, */projector.ts, bus.ts, and import/**", () => {
    const source = `import { SqlClient } from "effect/sql"\nexport const a = SqlClient\nexport const b = "SELECT id FROM session"\nexport const c = "PRAGMA foreign_keys = ON"\nexport const d = sql\`1\`\n`
    expect(oxlintFindings(source, core("session/spawn.ts"))).toEqual([
      "1 vibest(sql-boundary)",
      "3 vibest(sql-boundary)",
      "4 vibest(sql-boundary)",
      "5 vibest(sql-boundary)",
    ])
    expect(oxlintFindings(source, core("session/sends.ts"))).toEqual([
      "1 vibest(sql-boundary)",
      "3 vibest(sql-boundary)",
      "4 vibest(sql-boundary)",
      "5 vibest(sql-boundary)",
    ])
    expect(oxlintFindings(source, core("session/sql.ts"))).toEqual([])
    expect(oxlintFindings(source, core("session/sql-reads.ts"))).toEqual([])
    expect(oxlintFindings(source, core("session/store.ts"))).toEqual([])
    expect(oxlintFindings(source, core("session/projector.ts"))).toEqual([])
    expect(oxlintFindings(source, core("automation/sql.ts"))).toEqual([])
    expect(oxlintFindings(source, core("automation/store.ts"))).toEqual([])
    expect(oxlintFindings(source, core("database/database.ts"))).toEqual([])
    expect(oxlintFindings(source, core("bus.ts"))).toEqual([])
  })

  it("no-background-loop: unbounded loops in core and server only", () => {
    const source = `import { Effect, Stream } from "effect"
export const a = Effect.forever(Effect.void)
export const b = setInterval(() => {}, 1)
export const c = Stream.tick("1 second")
export const d = Effect.repeat(Effect.void, { times: 3 })
export const e = Effect.repeat(Effect.void, { until: () => true })
export const f = Effect.repeat(Effect.void, Schedule.spaced("1 second"))
export const g = Effect.schedule(Effect.void, Schedule.spaced("1 second"))
export const h = globalThis.setInterval
export const i = setInterval
`

    expect(oxlintFindings(source, "packages/server/src/a.ts")).toEqual([
      "10 vibest(no-background-loop)",
      "2 vibest(no-background-loop)",
      "3 vibest(no-background-loop)",
      "4 vibest(no-background-loop)",
      "7 vibest(no-background-loop)",
      "8 vibest(no-background-loop)",
      "9 vibest(no-background-loop)",
    ])
    expect(oxlintFindings(source, "packages/client/src/a.ts")).toEqual([])
  })

  it("no-background-loop: the approved file keeps only its one loop", () => {
    const forever = "export const a = pipe(x, Effect.forever)\n"
    expect(oxlintFindings(forever, "packages/core/src/plugin/supervisor.ts")).toEqual([])
    expect(
      oxlintFindings(forever + forever.replace("const a", "const b"), "packages/core/src/plugin/supervisor.ts"),
    ).toEqual(["2 vibest(no-background-loop)"])
  })
})

describe("no-module-let", () => {
  it("reports module-level let, exported or not, and allows let inside functions and const", () => {
    expect(
      oxlintFindings(`let one = 0
export let two = 0
export const three = () => {
  let inner = 0
  inner += 1
  return inner
}
export const bump = () => ++one + two
`),
    ).toEqual(["1 vibest(no-module-let)", "2 vibest(no-module-let)"])
  })
})

describe("package-imports", () => {
  it("checks dynamic imports, type queries, re-exports and relative paths that leave the package", () => {
    const source = `import * as a from "./a.ts"
import * as b from "../../server/src/server.ts"
export * from "../../../packages/core/src/bus.ts"
export type C = import("../../server/src/server.ts").C
export type D = typeof import("@vibest/client/client")
export const e = [a, b, import("@vibest/protocol/rpc"), import("@vibest/schema/id")]
export { f } from "@vibest/server/server"
`

    expect(oxlintFindings(source, "packages/core/src/x.ts")).toEqual([
      "2 vibest(package-imports)",
      "4 vibest(package-imports)",
      "5 vibest(package-imports)",
      "6 vibest(package-imports)",
      "7 vibest(package-imports)",
    ])
  })

  it("forbids @vibest/testkit in every packages/*/src/** and allows it in **/test/** and **/*.test.ts", () => {
    const tk = `import { tempDirectory } from "@vibest/testkit/fakes"\nexport const v = tempDirectory\n`

    for (const file of [
      "packages/core/src/a.ts",
      "packages/server/src/a.ts",
      "packages/cli/src/a.ts",
      "packages/platform-bun/src/a.ts",
      "packages/unknown-pkg/src/a.ts",
      "packages/foo/src/test/helper.ts",
      "tools/verify/src/a.ts",
    ])
      expect(oxlintFindings(tk, file)).toEqual(["1 vibest(package-imports)"])

    for (const file of [
      "packages/core/test/a.test.ts",
      "packages/server/test/a.test.ts",
      "packages/cli/test/a.test.ts",
      "packages/platform-bun/test/a.test.ts",
      "packages/testkit/src/a.ts",
    ])
      expect(oxlintFindings(tk, file)).toEqual([])
  })

  it("forbids a package's fakes/ in every packages/*/src/** and allows them in tests, testkit and other fakes", () => {
    const named = `import { fakeGitLayer } from "@vibest/core/fakes/fake-git"\nexport const v = fakeGitLayer\n`
    const relative = `import { fakeGitLayer } from "../fakes/fake-git.ts"\nexport const v = fakeGitLayer\n`

    expect(oxlintFindings(named, "packages/server/src/a.ts")).toEqual(["1 vibest(package-imports)"])
    expect(oxlintFindings(relative, "packages/core/src/a.ts")).toEqual(["1 vibest(package-imports)"])

    for (const file of ["packages/server/test/a.test.ts", "packages/testkit/src/a.ts", "packages/server/fakes/a.ts"])
      expect(oxlintFindings(named, file)).toEqual([])

    expect(oxlintFindings(relative, "packages/core/test/a.test.ts")).toEqual([])
  })

  it("holds a package's fakes/ to the packages its src may import", () => {
    const server = `import { serve } from "@vibest/server/serve"\nexport const v = serve\n`
    const utilFake = `import { fakeHandle } from "@vibest/util/fakes/fake-handle"\nexport const v = fakeHandle\n`
    const testkit = `import { memoryBus } from "@vibest/testkit/bun"\nexport const v = memoryBus\n`

    expect(oxlintFindings(server, "packages/core/fakes/a.ts")).toEqual(["1 vibest(package-imports)"])
    expect(oxlintFindings(testkit, "packages/core/fakes/a.ts")).toEqual(["1 vibest(package-imports)"])
    expect(oxlintFindings(utilFake, "packages/core/fakes/a.ts")).toEqual([])
  })
})

describe("no-src-tests", () => {
  it("forbids *.test.ts inside packages/*/src/** and allows them under packages/*/test/**", () => {
    const source = `export const ok = true\n`
    expect(oxlintFindings(source, "packages/core/src/plugin/registry.test.ts")).toEqual(["1 vibest(no-src-tests)"])
    expect(oxlintFindings(source, "packages/cli/src/foo.test.ts")).toEqual(["1 vibest(no-src-tests)"])
    expect(oxlintFindings(source, "packages/core/test/plugin/registry.test.ts")).toEqual([])
  })
})

const antiSlopCases = [
  {
    rule: "anti-slop/no-array-filter-map",
    reported: `export const f = (xs: number[]) => xs.filter((x) => x > 1).map((x) => x * 2)
export const g = (xs: number[]) => xs.map((x) => x * 2).filter((x) => x > 1)
`,
    findings: ["1 anti-slop(no-array-filter-map)", "2 anti-slop(no-array-filter-map)"],
    accepted: `export const f = (xs: number[]) => xs.flatMap((x) => (x > 1 ? [x * 2] : []))
`,
  },
  {
    rule: "anti-slop/no-chained-type-assertions",
    reported: `export const f = (x: string) => x as unknown as number
`,
    findings: ["1 anti-slop(no-chained-type-assertions)"],
    accepted: `export const f = (x: string) => x as string
`,
  },
  {
    rule: "anti-slop/no-conditional-empty-object-spread",
    reported: `export const f = (a: boolean) => ({ ...(a ? { b: 1 } : {}) })
`,
    findings: ["1 anti-slop(no-conditional-empty-object-spread)"],
    accepted: `export const f = (a: boolean) => ({ b: a ? 1 : undefined })
`,
  },
  {
    rule: "anti-slop/no-known-value-widening",
    reported: `export const f = () => {
  const value: unknown = 1

  return value
}
`,
    findings: ["2 anti-slop(no-known-value-widening)"],
    accepted: `export const f = () => {
  const value: number = 1

  return value
}
`,
  },
  {
    rule: "anti-slop/no-module-mocking",
    reported: `import { vi } from "vitest"

vi.mock("./a.ts")
`,
    findings: ["3 anti-slop(no-module-mocking)"],
    accepted: `import { vi } from "vitest"

export const spy = vi.fn()
`,
  },
  {
    rule: "anti-slop/no-object-parameters",
    reported: `export const f = (input: object) => input
`,
    findings: ["1 anti-slop(no-object-parameters)"],
    accepted: `type Input = { readonly a: number }

export const f = (input: Input) => input.a
`,
  },
  {
    rule: "anti-slop/no-reduce-accumulator-copy",
    reported: `export const f = (xs: number[]) => xs.reduce((acc: number[], x) => acc.concat(x), [])
`,
    findings: ["1 anti-slop(no-reduce-accumulator-copy)"],
    accepted: `export const f = (xs: number[]) => xs.reduce((acc, x) => acc + x, 0)
`,
  },
  {
    rule: "anti-slop/no-reflect-apply",
    reported: `export const f = (g: () => number) => Reflect.apply(g, undefined, [])
`,
    findings: ["1 anti-slop(no-reflect-apply)"],
    accepted: `export const f = (g: () => number) => g()
`,
  },
  {
    rule: "anti-slop/no-reflect-get",
    reported: `export const f = (o: { a: number }) => Reflect.get(o, "a")
`,
    findings: ["1 anti-slop(no-reflect-get)"],
    accepted: `export const f = (o: { a: number }) => o.a
`,
  },
  {
    rule: "anti-slop/no-runtime-typeof",
    reported: `export const f = (x: string | number) => typeof x === "string"
`,
    findings: ["1 anti-slop(no-runtime-typeof)"],
    accepted: `export const f = (x: string) => x.length
`,
  },
  {
    rule: "anti-slop/no-shape-in-symbol-names",
    reported: `export const rowShape = 1
`,
    findings: ["1 anti-slop(no-shape-in-symbol-names)"],
    accepted: `export const rowLayout = 1
`,
  },
  {
    rule: "anti-slop/no-unknown-parameters",
    reported: `export const f = (x: unknown) => String(x)
`,
    findings: ["1 anti-slop(no-unknown-parameters)"],
    accepted: `export const f = (cause: unknown) => String(cause)
`,
  },
  {
    rule: "anti-slop/no-unknown-returns",
    reported: `export function f(): unknown {
  return 1
}
`,
    findings: ["1 anti-slop(no-unknown-returns)", "2 anti-slop(no-known-value-widening)"],
    accepted: `export function f(): number {
  return 1
}
`,
  },
  {
    rule: "anti-slop/no-unknown-type-aliases",
    reported: `export type Value = unknown
`,
    findings: ["1 anti-slop(no-unknown-type-aliases)"],
    accepted: `export type Value = number
`,
  },
  {
    rule: "anti-slop/no-unsafe-dictionary-type",
    reported: `export type Bag = Record<string, unknown>
`,
    findings: ["1 anti-slop(no-unsafe-dictionary-type)"],
    accepted: `export type Bag = Record<string, number>
`,
  },
  {
    rule: "anti-slop/no-widen-then-assert",
    reported: `export const f = () => {
  const value: unknown = "a"

  return value as string
}
`,
    findings: ["2 anti-slop(no-known-value-widening)", "4 anti-slop(no-widen-then-assert)"],
    accepted: `export const f = () => {
  const value = "a"

  return value
}
`,
  },
  {
    rule: "anti-slop/require-readable-spacing",
    reported: `export const f = (a: number) => {
  const b = a + 1
  return b
}
`,
    findings: ["3 anti-slop(require-readable-spacing)"],
    accepted: `export const f = (a: number) => {
  const b = a + 1

  return b
}
`,
  },
  {
    rule: "anti-slop-effect/no-manual-effect-error-tag",
    reported: `import { Effect } from "effect"

export const f = (e: Effect.Effect<number, { readonly _tag: "A" }>) =>
  Effect.catch(e, (error) => (error._tag === "A" ? Effect.succeed(1) : Effect.fail(error)))
`,
    findings: ["4 anti-slop-effect(no-manual-effect-error-tag)"],
    accepted: `import { Effect } from "effect"

export const f = (e: Effect.Effect<number, { readonly _tag: "A" }>) => Effect.catchTag(e, "A", () => Effect.succeed(1))
`,
  },
  {
    rule: "anti-slop-effect/no-manual-tag-comparison",
    reported: `type T = { readonly _tag: "A" } | { readonly _tag: "B" }

export const f = (t: T) => t._tag === "A"
`,
    findings: ["3 anti-slop-effect(no-manual-tag-comparison)"],
    accepted: `type T = { readonly kind: "A" } | { readonly kind: "B" }

export const f = (t: T) => t.kind === "A"
`,
  },
  {
    rule: "anti-slop-effect/no-manual-tagged-construction",
    reported: `export const a = { _tag: "A", value: 1 }
`,
    findings: ["1 anti-slop-effect(no-manual-tagged-construction)"],
    accepted: `export const a = { kind: "A", value: 1 }
`,
  },
  {
    rule: "anti-slop-effect/no-service-constructor-imports",
    reported: `import { makeStore } from "./store.ts"

export const s = makeStore
`,
    findings: ["1 anti-slop-effect(no-service-constructor-imports)"],
    accepted: `import { Store } from "./store.ts"

export const s = Store
`,
  },
  {
    rule: "anti-slop-effect/prefer-effect-match",
    reported: `export const f = (x: "a" | "b" | "c") => (x === "a" ? 1 : x === "b" ? 2 : 3)
`,
    findings: ["1 anti-slop-effect(prefer-effect-match)"],
    accepted: `export const f = (x: "a" | "b") => (x === "a" ? 1 : 2)
`,
  },
]

describe("anti-slop", () => {
  const antiSlopFindings = (source, rules) => oxlintFindings(source, "fixture.ts", { rules, keep: isAntiSlop })

  it.each(antiSlopCases)("$rule reports its pattern", ({ reported, findings }) => {
    expect(antiSlopFindings(reported)).toEqual(findings)
  })

  it.each(antiSlopCases)("$rule accepts the same intent written plainly", ({ accepted }) => {
    expect(antiSlopFindings(accepted)).toEqual([])
  })

  it("every enabled anti-slop rule has a case", () => {
    const config = JSON.parse(fs.readFileSync(path.join(root, ".oxlintrc.json"), "utf8"))

    const enabled = Object.entries(config.rules).flatMap(([rule, level]) =>
      isAntiSlop(rule) && level !== "off" ? [rule] : [],
    )

    expect(antiSlopCases.map(({ rule }) => rule).toSorted()).toEqual(enabled.toSorted())
  })

  it("require-safety-comment-for-type-assertion, off in the config, reports an assertion without a SAFETY note when enabled", () => {
    const rules = { "anti-slop/require-safety-comment-for-type-assertion": "error" }
    expect(antiSlopFindings(`export const f = (x: string | number) => x as string\n`, rules)).toEqual([
      "1 anti-slop(require-safety-comment-for-type-assertion)",
    ])
    expect(
      antiSlopFindings(
        `export const f = (x: string | number) =>\n  // SAFETY: callers pass a string\n  x as string\n`,
        rules,
      ),
    ).toEqual([])
    expect(antiSlopFindings(`export const f = () => ["a"] as const\n`, rules)).toEqual([])
  })
})
