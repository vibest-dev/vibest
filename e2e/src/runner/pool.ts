import childProcess from "node:child_process"
import fs from "node:fs/promises"
import path from "node:path"

import { acquire, machineSlots } from "../../../tools/slot.ts"
import { checkout } from "../world.ts"

export const shared = path.join(
  childProcess
    .spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: checkout })
    .stdout.toString()
    .trim() || path.join(checkout, ".git"),
  "vibest-e2e",
)

export const pool = async <T extends { readonly id: string }>(
  items: ReadonlyArray<T>,
  run: (item: T) => Promise<void>,
  jobs: number | undefined,
) => {
  const cap = jobs ?? machineSlots
  const queue = [...items]

  const workers = Array.from({ length: Math.min(cap, queue.length) }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
      const release = await acquire(`e2e ${item.id}`, jobs === undefined)

      try {
        await run(item)
      } finally {
        await release()
      }
    }
  })

  await Promise.all(workers)
}

const timingsFile = path.join(shared, "timings.json")

export const lastMs = async (): Promise<Record<string, number>> =>
  JSON.parse(await fs.readFile(timingsFile, "utf8").catch(() => "{}")) as Record<string, number>

export const saveMs = async (ms: Record<string, number>) => {
  await fs.mkdir(shared, { recursive: true })
  const merged = { ...(await lastMs()), ...ms }
  await fs.writeFile(`${timingsFile}.${process.pid}`, JSON.stringify(merged, null, 1))
  await fs.rename(`${timingsFile}.${process.pid}`, timingsFile)
}
