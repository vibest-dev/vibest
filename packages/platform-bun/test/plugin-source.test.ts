import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { assert, it } from "@effect/vitest"

import * as Platform from "#platform"

const write = async (file: string, text: string) => {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, text)
}

const folder = async () => fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "vibest-plugin-source-")))

it("a dependency is watched in the plugin package until it resolves, even while its folder is half installed", async () => {
  const dir = await folder()
  const entry = path.join(dir, "src", "main.ts")
  const installed = path.join(dir, "node_modules", "e2e-dep")
  await write(path.join(dir, "package.json"), JSON.stringify({ name: "e2e-packaged", exports: "./src/main.ts" }))
  await write(
    entry,
    'import dep from "e2e-dep"\nimport { Plugin } from "@vibest/plugin"\nexport default [dep, Plugin]\n',
  )
  assert.throws(() => Bun.resolveSync("e2e-dep", path.dirname(entry)))
  assert.deepStrictEqual(Platform.makePluginLoader().graph(entry).unresolved.toSorted(), [
    installed,
    path.join(dir, "src", "node_modules", "e2e-dep"),
  ])

  await write(path.join(installed, "package.json"), JSON.stringify({ name: "e2e-dep", exports: "./index.js" }))
  assert.deepStrictEqual(Platform.makePluginLoader().graph(entry).unresolved, [installed])
  await write(path.join(installed, "index.js"), "export default 1\n")
  assert.deepStrictEqual(Platform.makePluginLoader().graph(entry).unresolved, [])
  assert.strictEqual(Bun.resolveSync("e2e-dep", path.dirname(entry)), path.join(installed, "index.js"))
  await fs.rm(dir, { recursive: true })
})

const collected = async (refs: ReadonlyArray<WeakRef<object>>) => {
  for (let round = 0; round < 10; round++) {
    await Bun.sleep(1)
    Bun.gc(true)
  }

  return refs.filter((ref) => ref.deref() === undefined).length
}

it("a reload frees the previous revision: its exports and the module it imported lazily are collected", async () => {
  const dir = await folder()
  const entry = path.join(dir, "index.ts")
  const loader = Platform.makePluginLoader()
  const revisions: Array<WeakRef<object>> = []
  const lazies: Array<WeakRef<object>> = []
  const held: Array<object> = []

  const reload = async (n: number) => {
    await write(entry, `export const lazy = () => import("./lazy.ts")\nexport const n = ${n}\n`)
    await write(path.join(dir, "lazy.ts"), `export const n = ${n}\n`)
    const loaded = await loader.load(entry, false)
    const lazy = Object.fromEntries(Object.entries(loaded)).lazy

    revisions.push(new WeakRef(loaded))
    lazies.push(new WeakRef(await lazy()))

    if (n < 5) held.push(loaded)
  }

  for (let n = 0; n < 20; n++) await reload(n)

  assert.deepStrictEqual([await collected(revisions), await collected(lazies)], [15, 15])
  held.length = 0
  assert.deepStrictEqual([await collected(revisions), await collected(lazies)], [20, 20])
  await fs.rm(dir, { recursive: true })
})

it("a plugin with a top-level await fails to load, telling the author where to move it", async () => {
  const dir = await folder()
  const entry = path.join(dir, "tla.ts")
  await write(entry, 'const ready = await Promise.resolve(1)\nexport default { id: "tla", effect: () => ready }\n')

  const error = await Platform.makePluginLoader()
    .load(entry, false)
    .then(
      () => "",
      (e: Error) => e.message,
    )

  assert.include(error, "a plugin has no top-level await (move it into effect or setup)")
  assert.include(error, "tla.ts:1")
  await fs.rm(dir, { recursive: true })
})

const fixture = async (files: Record<string, string>) => {
  const dir = await folder()

  for (const [name, text] of Object.entries(files)) await write(path.join(dir, name), text)

  const loaded = await Platform.makePluginLoader().load(path.join(dir, "index.ts"), false)

  return { dir, loaded: Object.fromEntries(Object.entries(loaded)) }
}

it("a plugin imports dynamically: a builtin, a computed specifier, and a local file that stays one module", async () => {
  const { dir, loaded } = await fixture({
    "index.ts": `export const probe = async () => {
  const name = "node:os"
  const first = await import("./lazy.ts")
  const again = await import("./lazy.ts")

  return [typeof (await import("node:path")).join, typeof (await import(name)).platform, first === again, first.value]
}
`,
    "lazy.ts": "export const value = 7\n",
  })

  assert.deepStrictEqual(await loaded.probe(), ["function", "function", true, 7])
  await fs.rm(dir, { recursive: true })
})

it("a plugin's ESM-only dependency loads through import conditions", async () => {
  const { dir, loaded } = await fixture({
    "index.ts": 'export { value } from "esm-only"\n',
    "node_modules/esm-only/package.json": JSON.stringify({
      name: "esm-only",
      type: "module",
      exports: { import: "./index.js" },
    }),
    "node_modules/esm-only/index.js": "export const value = 'esm'\n",
  })

  assert.strictEqual(loaded.value, "esm")
  await fs.rm(dir, { recursive: true })
})

it("each file of a plugin sees its own __dirname and import.meta", async () => {
  const { dir, loaded } = await fixture({
    "index.ts": 'export { here } from "./sub/helper.ts"\nexport const entry = __dirname\n',
    "sub/helper.ts": "export const here = [__dirname, import.meta.dir, import.meta.url]\n",
  })

  assert.strictEqual(loaded.entry, dir)
  assert.deepStrictEqual(loaded.here, [
    path.join(dir, "sub"),
    path.join(dir, "sub"),
    `file://${path.join(dir, "sub", "helper.ts")}`,
  ])
  await fs.rm(dir, { recursive: true })
})

it("a plugin's require.resolve finds a builtin and a dependency's asset by package name", async () => {
  const { dir, loaded } = await fixture({
    "index.ts": 'export const found = [require.resolve("node:path"), require.resolve("assets/data.txt")]\n',
    "node_modules/assets/package.json": JSON.stringify({ name: "assets" }),
    "node_modules/assets/data.txt": "data\n",
  })

  assert.deepStrictEqual(loaded.found, ["path", path.join(dir, "node_modules", "assets", "data.txt")])
  await fs.rm(dir, { recursive: true })
})

it("a plugin's own JSON file is read again on each load, not kept from the last revision", async () => {
  const dir = await folder()
  const entry = path.join(dir, "index.ts")
  const loader = Platform.makePluginLoader()
  await write(
    entry,
    'import config from "./config.json"\nconfig.seen = (config.seen ?? 0) + 1\nexport { config }\nexport const imported = async () => (await import("./config.json", { with: { type: "json" } })).default\nexport const meta = () => import("./meta.json", { with: { type: "json" } })\n',
  )
  await write(path.join(dir, "config.json"), '{ "name": "first" }')
  await write(path.join(dir, "meta.json"), '{ "name": "p", "version": "1.0.0" }')
  const first = Object.fromEntries(Object.entries(await loader.load(entry, false)))
  await write(path.join(dir, "config.json"), '{ "name": "second" }')
  const second = Object.fromEntries(Object.entries(await loader.load(entry, false)))

  const meta = await second.meta()
  const native = await import(path.join(dir, "meta.json"), { with: { type: "json" } })

  assert.strictEqual(await second.imported(), second.config)
  assert.deepStrictEqual({ ...meta }, { ...native })
  assert.deepStrictEqual(
    [first.config, second.config],
    [
      { name: "first", seen: 1 },
      { name: "second", seen: 1 },
    ],
  )
  await fs.rm(dir, { recursive: true })
})

it("a local file imported by a computed path brings its own static imports", async () => {
  const { dir, loaded } = await fixture({
    "index.ts": "export const pick = (name: string) => import(`./helpers/${name}.ts`)\n",
    "helpers/greet.ts": 'import { word } from "./other.ts"\nexport const greeting = `hello ${word}`\n',
    "helpers/other.ts": 'export const word = "world"\n',
  })

  assert.strictEqual((await loaded.pick("greet")).greeting, "hello world")
  await fs.rm(dir, { recursive: true })
})
