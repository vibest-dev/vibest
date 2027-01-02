import type { WorkContext } from "@vibest/state/branch"
import { expect, it } from "vitest"

import { WorkContextState, type WorkPlace } from "./context.ts"

interface FakeContext {
  readonly spawn: (task: (cx: FakeContext) => Promise<void>) => void
  readonly notify: () => void
}

const cx: FakeContext = { spawn: (task) => void task(cx), notify: () => undefined }

const SHOP: WorkPlace = { directory: "/work", on: null, git: true }
const MINI: WorkPlace = { directory: "/work", on: "mini", git: true }

const numbers = (files: number): WorkContext => ({
  branch: "main",
  head: "1a2b3c",
  upstream: null,
  ahead: 0,
  behind: 0,
  files,
  add: files,
  del: 0,
  base: null,
  commits: 0,
  remote: false,
})

it("shows a folder's last numbers at once when it is shown again, also after a read that failed", async () => {
  let git: (on: string | null) => Promise<WorkContext> = async (on) => numbers(on === null ? 1 : 2)
  const work = new WorkContextState((_directory, on) => git(on))

  const show = async (where: WorkPlace | null) => {
    work.follow(where, cx as never)
    const atOnce = work.context?.files

    await expect.poll(() => work.loading).toBe(false)

    return [atOnce, work.context?.files, work.failed]
  }

  expect(await show(SHOP)).toEqual([undefined, 1, false])
  expect(await show(MINI)).toEqual([undefined, 2, false])

  git = async () => {
    throw new Error("no git")
  }

  expect(await show(SHOP)).toEqual([1, 1, true])
  expect(await show(null)).toEqual([undefined, undefined, false])

  git = async () => numbers(3)
  expect(await show(MINI)).toEqual([2, 3, false])
  expect(await show({ ...MINI, git: false })).toEqual([undefined, undefined, false])
})
