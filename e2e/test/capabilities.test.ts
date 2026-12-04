import { expect, test } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"

const features = path.join(import.meta.dirname, "../../docs/features")
const main = path.join(import.meta.dirname, "../src/main.ts")

const definitions = async () =>
  (
    await Promise.all(
      (await fs.readdir(features)).map(async (file) =>
        [...(await fs.readFile(path.join(features, file), "utf8")).matchAll(/^#{2,} ([A-Z]+\d+)\. /gm)].map((m) => ({
          id: m[1]!,
          file,
        })),
      ),
    )
  ).flat()

test("every capability id in docs/features is defined once", async () => {
  const all = await definitions()
  const repeated = all.filter((d) => all.filter((other) => other.id === d.id).length > 1)

  expect(repeated).toEqual([])
})

test("every E2E check names a capability that docs/features defines", async () => {
  const defined = new Set((await definitions()).map((d) => d.id))

  const listed = JSON.parse(Bun.spawnSync(["bun", main, "--list"]).stdout.toString()) as Array<{
    id: string
    covers: ReadonlyArray<string>
  }>

  const named = listed.flatMap((check) => [check.id, ...check.covers])

  expect(named.filter((id) => !defined.has(id.split("-")[0]!))).toEqual([])
})
