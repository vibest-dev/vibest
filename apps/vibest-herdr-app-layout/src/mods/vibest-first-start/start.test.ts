import type { VibestHarness } from "@vibest/state/vibest-model"
import { describe, expect, it } from "vitest"

import { INSTALL_LINE } from "./install-line.ts"
import { offeredHarnesses, startFirst, type StartHost } from "./start.ts"

const readme = import.meta.glob(["../../../../../README.md"], { query: "?raw", import: "default", eager: true })

const recorder = (added: string | null = "prj_new") => {
  const calls: string[] = []

  const host: StartHost<string> = {
    addProject: async (directory) => {
      calls.push(`add ${directory}`)

      return added
    },
    listed: async (projectId) => {
      calls.push(`wait for ${projectId}`)

      return `group of ${projectId}`
    },
    open: async (group, harness) => {
      calls.push(`open ${group} with ${harness}`)
    },
  }

  return { calls, host }
}

describe("Start", () => {
  it("adds the folder that is no project yet, then opens its first conversation with the coding agent", async () => {
    const { calls, host } = recorder()

    await startFirst({ projectId: null, directory: "/me/shop", git: true }, "claude", host)
    expect(calls).toEqual(["add /me/shop", "wait for prj_new", "open group of prj_new with claude"])
  })

  it("adds nothing for a project that is there", async () => {
    const { calls, host } = recorder()

    await startFirst({ projectId: "prj_1", directory: "/me/shop", git: true }, "pi", host)
    expect(calls).toEqual(["wait for prj_1", "open group of prj_1 with pi"])
  })

  it("fails and opens nothing when the project could not be added", async () => {
    const { calls, host } = recorder(null)

    await expect(startFirst({ projectId: null, directory: "/me/shop", git: false }, "pi", host)).rejects.toThrow()
    expect(calls).toEqual(["add /me/shop"])
  })
})

describe("the coding agents on this computer", () => {
  const claude: VibestHarness = { id: "claude", availability: "available" }
  const pi: VibestHarness = { id: "pi", availability: "outdated", fix: ["vibest", "harness", "upgrade", "pi"] }
  const grok: VibestHarness = { id: "grok", availability: "missing" }

  it("lists the installed ones, also those that need a fix", () => {
    expect(offeredHarnesses([claude, grok, pi])).toEqual({ noneInstalled: false, rows: [claude, pi] })
  })

  it("lists all of them when none is installed", () => {
    expect(offeredHarnesses([grok])).toEqual({ noneInstalled: true, rows: [grok] })
    expect(offeredHarnesses([])).toEqual({ noneInstalled: false, rows: [] })
  })
})

it("gives the same line to copy as the README", () => {
  expect(Object.values(readme)).toEqual([expect.stringContaining(`\n${INSTALL_LINE}\n`)])
})
