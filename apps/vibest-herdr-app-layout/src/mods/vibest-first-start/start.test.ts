import { LOCAL, mockState, projectOf, sessionOf } from "@vibest/state/fakes/vibest-mock"
import { projectGroups } from "@vibest/state/project-groups"
import type { VibestHarness, VibestSession } from "@vibest/state/vibest-model"
import { describe, expect, it } from "vitest"

import { startPlace, startPlaces } from "../../shared/start-places.ts"
import { INSTALL_LINE } from "./install-line.ts"
import { Awaited, nothingLeftToSay, offeredHarnesses, projectFirst, startFirst, type StartHost } from "./start.ts"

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

it.each(["prj_first", "prj_second"])(
  "launches in the picked one of two clones of one repository: %s",
  async (picked) => {
    const repositories = [{ path: "", identity: "github.com/me/shop" }]

    const groups = projectGroups({
      ...mockState(1),
      projects: ["prj_first", "prj_second"].map((projectId) =>
        projectOf({ projectId, directory: `/me/${projectId}`, repositories }),
      ),
      sessions: [],
    })

    const launched: (string | undefined)[] = []

    await startFirst({ projectId: picked, directory: `/me/${picked}`, git: true }, "claude", {
      addProject: async () => null,
      listed: async (projectId) => projectFirst(groups, LOCAL, projectId)!,
      open: async (group) => {
        launched.push(startPlace({ places: startPlaces(group), environmentId: LOCAL })?.projectId)
      },
    })
    expect(groups).toHaveLength(1)
    expect(launched).toEqual([picked])
  },
)

describe("waiting for the added project", () => {
  const waiting = () => {
    const listed: string[] = []
    const late: Array<() => void> = []
    const awaited = new Awaited<string>((_ms, then) => late.push(then))

    return { listed, late, awaited, project: awaited.wait(() => listed[0]) }
  }

  it("does not wait for a project that is listed", async () => {
    const { late, awaited } = waiting()

    await expect(awaited.wait(() => "shop")).resolves.toBe("shop")
    expect(late).toHaveLength(1)
  })

  it("goes on when the project appears", async () => {
    const { listed, late, awaited, project } = waiting()

    awaited.follow(true)
    listed.push("shop")
    awaited.follow(true)
    late[0]!()
    await expect(project).resolves.toBe("shop")
  })

  it("ends when the connection goes", async () => {
    const { awaited, project } = waiting()

    awaited.follow(false)
    await expect(project).rejects.toThrow()
  })

  it("ends when the project never appears", async () => {
    const { late, project } = waiting()

    late[0]!()
    await expect(project).rejects.toThrow()
  })
})

it("leaves the popup nothing to say once a conversation runs, in any program, but not while Start is under way", () => {
  const running = (session: VibestSession) => ({ ...mockState(1), sessions: [session] })
  const inHc = running(sessionOf({ sessionId: "ses_hc", address: "t1" }))
  const elsewhere = running(sessionOf({ sessionId: "ses_other" }))

  expect(nothingLeftToSay(inHc, false)).toBe(true)
  expect(nothingLeftToSay(elsewhere, false)).toBe(true)
  expect(nothingLeftToSay(elsewhere, true)).toBe(false)
  expect(nothingLeftToSay({ ...mockState(1), sessions: [] }, false)).toBe(false)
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
