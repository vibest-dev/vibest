import { expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { acquire } from "../../tools/slot.ts"

const temp = () => fs.mkdtemp(path.join(os.tmpdir(), "vbe-slot-test-"))

test("a late arrival waits for the held slot and gets it once it is released", async () => {
  const dir = await temp()
  const release = await acquire("first", true, dir, 1, () => true)
  let second: (() => Promise<void>) | undefined
  const waiting = acquire("second", true, dir, 1, () => true).then((got) => (second = got))

  await Bun.sleep(600)
  expect(second).toBeUndefined()
  await release()
  await waiting
  await second!()
  expect(await fs.readdir(dir)).toEqual([])
})

test("load at or above the cores admits nobody beside a running holder", async () => {
  const dir = await temp()
  const release = await acquire("first", true, dir, 4, () => false)
  let second: (() => Promise<void>) | undefined
  const waiting = acquire("second", true, dir, 4, () => false).then((got) => (second = got))

  await Bun.sleep(600)
  expect(second).toBeUndefined()
  await release()
  await waiting
  await second!()
})

test("a slot whose holder was killed is taken over, and nothing is left behind", async () => {
  const dir = await temp()
  await fs.writeFile(path.join(dir, "0"), "999999 killed")
  await fs.utimes(path.join(dir, "0"), new Date(0), new Date(0))
  const release = await acquire("next", true, dir, 1, () => true)

  expect(await fs.readFile(path.join(dir, "0"), "utf8")).toBe(`${process.pid} next`)
  await release()
  expect(await fs.readdir(dir)).toEqual([])
})
