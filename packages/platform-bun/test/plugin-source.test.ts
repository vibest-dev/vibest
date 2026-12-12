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

it(
  "a plugin reloaded 150 times does not grow vibestd: each revision is built and evaluated with no module record kept",
  { timeout: 180_000 },
  async () => {
    const dir = await folder()
    const entry = path.join(dir, "big.ts")
    const data = Array.from({ length: 20_000 }, (_, i) => `"item-${i}-${"x".repeat(40)}"`).join(",")
    const loader = Platform.makePluginLoader()

    const rss = () => {
      Bun.gc(true)

      return process.memoryUsage().rss / 1e6
    }

    const samples: Array<number> = []

    for (let n = 1; n <= 150; n++) {
      await write(
        entry,
        `import { Effect } from "effect"\nimport { Plugin } from "@vibest/plugin"\nconst data = [${data}]\nexport default Plugin.define({ id: "big-${n}", effect: () => Effect.sync(() => void data.length) })\n`,
      )
      const loaded = await loader.load(entry, false)

      assert.include(JSON.stringify(Object.entries(loaded)), `big-${n}`)

      if (n % 10 === 0) samples.push(Math.round(rss()))
    }

    const growth = samples.at(-1)! - samples[4]!

    assert.isBelow(
      growth,
      60,
      `RSS grew ${growth} MB from reload 50 to 150 of a 1 MB plugin; every tenth: ${samples.join(", ")}`,
    )
    await fs.rm(dir, { recursive: true })
  },
)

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

  assert.strictEqual(error, "a plugin cannot use top-level await: move it into effect or setup")
  await fs.rm(dir, { recursive: true })
})
