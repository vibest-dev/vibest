import { describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { checks } from "../src/catalog.ts"
import { cacheKeys, rememberPasses, scenario } from "../src/runner/cache.ts"

const temp = () => fs.mkdtemp(path.join(os.tmpdir(), "vbe-cache-test-"))

describe("cache key", () => {
  test("follows relative imports outside the scenarios folder, recursively", async () => {
    const root = await temp()
    await fs.mkdir(path.join(root, "scenarios"))
    await fs.mkdir(path.join(root, "protocol"))
    await fs.writeFile(path.join(root, "scenarios/exits.ts"), 'import { a } from "../protocol/protocol.ts"\n')
    await fs.writeFile(path.join(root, "protocol/protocol.ts"), 'export * from "./schema.ts"\n')
    await fs.writeFile(path.join(root, "protocol/schema.ts"), "export const a = 1\n")
    const before = await scenario(path.join(root, "scenarios/exits.ts"))
    await fs.writeFile(path.join(root, "protocol/schema.ts"), "export const a = 2\n")
    expect(await scenario(path.join(root, "scenarios/exits.ts"))).not.toBe(before)
  })

  test("follows each importer's workspace links without hashing unrelated sources", async () => {
    const root = await temp()
    const entry = path.join(root, "area.ts")
    const api = path.join(root, "api")
    const schema = path.join(root, "schema")

    for (const [consumer, provider] of [
      [root, api],
      [api, schema],
    ] as const) {
      const scope = path.join(consumer, "node_modules/@vibest")
      await fs.mkdir(scope, { recursive: true })
      await fs.mkdir(provider)
      await fs.writeFile(path.join(provider, "package.json"), JSON.stringify({ exports: { "./*": "./*.ts" } }))
      await fs.symlink(provider, path.join(scope, path.basename(provider)), "dir")
    }

    await fs.writeFile(entry, 'import { issue } from "@vibest/api/page"\n')
    await fs.writeFile(
      path.join(api, "page.ts"),
      [
        "#!/usr/bin/env bun",
        'export { issue } from "@vibest/schema/issue"',
        'import type { Info } from "@vibest/schema/info"',
        'import "@vibest/schema/setup"',
        'export type Lazy = import("./lazy.ts").Lazy',
        'const example = `import type { Other } from "@vibest/schema/unrelated"`',
      ].join("\n"),
    )
    await fs.writeFile(path.join(schema, "issue.ts"), 'export { issue } from "./leaf.ts"\n')
    await fs.writeFile(path.join(schema, "leaf.ts"), "export const issue = 1\n")
    await fs.writeFile(path.join(schema, "info.ts"), 'export type { Info } from "./detail.ts"\n')
    await fs.writeFile(path.join(schema, "detail.ts"), "export type Info = string\n")
    await fs.writeFile(path.join(schema, "setup.ts"), "export {}\n")
    await fs.writeFile(path.join(api, "lazy.ts"), "export type Lazy = number\n")

    for (const name of ["schema/leaf.ts", "schema/detail.ts", "schema/setup.ts", "api/lazy.ts"]) {
      const before = await scenario(entry)
      await fs.appendFile(path.join(root, name), "export const changed = 1\n")
      expect(await scenario(entry)).not.toBe(before)
    }

    const before = await scenario(entry)
    await fs.writeFile(path.join(schema, "unrelated.ts"), "export {}\n")
    expect(await scenario(entry)).toBe(before)
  })

  test("each check keeps its full area even when selected by id", () => {
    const primary = checks.find((c) => c.id === "M1")!
    const extra = checks.find((c) => c.id === "M11")!
    expect(extra.sources).toBe(primary.sources)
    expect(extra.sources).toContain(require.resolve("../src/scenarios/machines-repositories.ts"))
    expect(extra.sources).toContain(require.resolve("../src/scenarios/coverage.ts"))
  })

  test("hashes the whole area, including imports unique to a second group", async () => {
    const root = await temp()
    const primary = path.join(root, "primary.ts")
    const extra = path.join(root, "extra.ts")
    const helper = path.join(root, "helper.ts")
    await fs.writeFile(primary, "export {}")
    await fs.writeFile(extra, 'import "./helper.ts"')
    await fs.writeFile(helper, "export const value = 1")

    const before = await scenario(primary, extra)
    const unrelated = await scenario(primary)
    await fs.writeFile(helper, "export const value = 2")
    expect(await scenario(primary, extra)).not.toBe(before)
    expect(await scenario(primary)).toBe(unrelated)
  })

  test("rejects incomplete keys when a local import cannot be resolved", async () => {
    const root = await temp()
    const entry = path.join(root, "area.ts")

    for (const missing of ["@vibest/missing/source", "./missing.ts"]) {
      await fs.writeFile(entry, `import type { Value } from "${missing}"`)
      await expect(scenario(entry)).rejects.toThrow()
    }
  })

  test("hashes a diamond of imports the same every time", async () => {
    const root = await temp()
    await fs.writeFile(path.join(root, "area.ts"), 'import "./a.ts"\nimport "./b.ts"\n')
    await fs.writeFile(path.join(root, "a.ts"), 'import "./shared.ts"\n')
    await fs.writeFile(path.join(root, "b.ts"), 'import "./shared.ts"\n')
    await fs.writeFile(path.join(root, "shared.ts"), 'import "./a.ts"\nexport const s = 1\n')
    const hashes = new Set(await Promise.all(Array.from({ length: 20 }, () => scenario(path.join(root, "area.ts")))))
    expect(hashes.size).toBe(1)
  })

  test("changes when the compiled binary behind a stable launcher changes", async () => {
    const root = await temp()
    const launcher = path.join(root, "vibest.cjs")
    const compiled = path.join(root, "vibest")
    await fs.mkdir(path.join(root, "harnesses"))
    await fs.writeFile(launcher, "launcher")
    await fs.writeFile(compiled, "core 1")

    const key = await cacheKeys({
      login: { PATH: path.join(root, "harnesses") },
      binaries: [launcher, compiled],
      harnesses: path.join(root, "harnesses"),
      method: "npm",
      userFiles: {},
    })

    const { sources } = checks.find((c) => c.id === "D1")!
    const before = await key(sources, "D1")
    await fs.writeFile(compiled, "core 2")

    const after = await (
      await cacheKeys({
        login: { PATH: path.join(root, "harnesses") },
        binaries: [launcher, compiled],
        harnesses: path.join(root, "harnesses"),
        method: "npm",
        userFiles: {},
      })
    )(sources, "D1")

    expect(after).not.toBe(before)
  }, 60_000)

  test("a run whose invariants failed caches none of its passes", async () => {
    const into = path.join(await temp(), "cache")

    const passes = [
      { key: "k1", id: "D1" },
      { key: "k2", id: "S1" },
    ]

    await rememberPasses(passes, ["evidence holds a user model, provider or account value: H1.json"], into)
    expect(await fs.readdir(into).catch(() => [])).toEqual([])
    await rememberPasses(passes, [], into)
    expect((await fs.readdir(into)).sort()).toEqual(["k1", "k2"])
  })
})
