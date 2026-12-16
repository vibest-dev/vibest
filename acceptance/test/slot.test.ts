import { expect, spyOn, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { Slot } from "../src/slot.ts"

test("removing a slot leaves the shared Grok runtime intact", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "acceptance-"))
  const slot = new Slot("check", root)
  const stop = spyOn(slot, "stop").mockResolvedValue(undefined)
  const runtime = path.join(root, ".grok-runtime")
  const cached = path.join(runtime, "build")

  try {
    await fs.mkdir(runtime)
    await fs.writeFile(cached, "shared")

    for (const tree of [slot.work, slot.baseline]) {
      const grok = path.join(tree, "home/.grok")
      await fs.mkdir(grok, { recursive: true })
      await fs.symlink(runtime, path.join(grok, "runtime"))
    }

    await slot.remove()

    expect(stop).toHaveBeenCalledTimes(1)
    expect(await fs.readdir(root)).toEqual([".grok-runtime"])
    expect(await fs.readFile(cached, "utf8")).toBe("shared")
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})
