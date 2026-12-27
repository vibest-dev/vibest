import { describe, expect, it } from "vitest"

import { LOCAL, MINI, projectOf, sessionOf } from "../fakes/vibest-mock.ts"
import type { ProjectGroup } from "../src/project-groups.ts"
import { newWorkMember, placeOfSpace } from "../src/project-space.ts"
import { type OpenSpace, projectTerminals, spaceTabsState } from "../src/space-tabs.ts"

type Tab = OpenSpace["tabs"][number]

const tab = (over: Partial<Tab> = {}): Tab => ({
  id: "tb1",
  index: 1,
  name: "fix login",
  named: true,
  active: true,
  status: "working",
  ...over,
})

const space = (over: Partial<OpenSpace> = {}): OpenSpace => ({ id: "sp1", active: true, tabs: [tab()], ...over })

describe("spaceTabsState", () => {
  it("lists the active space's tabs", () => {
    const second = space({
      id: "sp2",
      tabs: [
        tab({ id: "tb1", index: 1, name: "server", named: true, active: false, status: "done" }),
        tab({ id: "tb2", index: 2, name: "2", named: false, active: true, status: null }),
      ],
    })

    expect(spaceTabsState([space({ active: false }), second], [])).toEqual({
      spaceId: "sp2",
      tabs: [
        { key: "space-tab:tb1", tabId: "tb1", title: "server", status: "done", active: false },
        {
          key: "space-tab:tb2",
          tabId: "tb2",
          title: "Terminal 2",
          status: null,
          active: true,
        },
      ],
    })
  })

  it("titles each unnamed tab from its own panes while keeping given names", () => {
    const claude = { key: "claude", name: "Claude Code", agent: true }
    const shell = { key: "shell", name: "zsh", agent: false }

    const open = space({
      id: "sp1",
      tabs: [
        tab({ id: "tb1", index: 1, name: "server", named: true, active: false, status: "done" }),
        tab({ id: "tb2", index: 2, name: "2", named: false, active: true, status: "working" }),
        tab({ id: "tb3", index: 3, name: "3", named: false, active: false, status: null }),
      ],
    })

    const panes = [
      { tab: "tb1", terminal: "t1", title: "bun dev", program: shell },
      { tab: "tb2", terminal: "t2", title: "✳ Refactor auth", program: claude },
      { tab: "tb3", terminal: "t3", title: "~/src/app", program: shell },
    ]

    expect(spaceTabsState([open], panes)).toEqual({
      spaceId: "sp1",
      tabs: [
        { key: "space-tab:tb1", tabId: "tb1", title: "server", status: "done", active: false },
        { key: "space-tab:tb2", tabId: "tb2", title: "Refactor auth", status: "working", active: true },
        { key: "space-tab:tb3", tabId: "tb3", title: "Terminal 3", status: null, active: false },
      ],
    })
  })

  it("is empty when the active space is the one that holds project conversations", () => {
    expect(spaceTabsState([space({ id: "vibest-projects" })], [])).toEqual({ spaceId: null, tabs: [] })
    expect(spaceTabsState([space({ id: "mini-hc/vibest-prj_1" }), space({ id: "sp1", active: false })], [])).toEqual({
      spaceId: null,
      tabs: [],
    })
  })
})

describe("projectTerminals", () => {
  const member = (projectId: string, environmentId: string, machine: string | null) => ({
    environmentId,
    label: machine,
    machine,
    project: projectOf({ projectId, environmentId }),
  })

  const here = member("prj_here", LOCAL, null)
  const there = member("prj", MINI, "mini")

  const group = (sessions: ProjectGroup["sessions"]): ProjectGroup => ({
    key: "shop",
    label: "shop",
    name: "shop",
    machine: null,
    members: [here, there],
    tops: [],
    sessions,
  })

  const project = {
    ...space({
      id: "mini/vibest-prj",
      tabs: [
        tab({ id: "mini/vibest-ses", active: false }),
        tab({ id: "mini/tb1", index: 2, named: false, active: false }),
        tab({ id: "mini/tb2", index: 3, named: false, status: null }),
      ],
    }),
    machine: "mini",
  }

  const plain = { ...space({ active: false, tabs: [tab({ id: "tb9" })] }), machine: null }

  const panes = ["vibest-ses", "tb1", "tb2"].map((id) => ({
    tab: `mini/${id}`,
    terminal: `mini/t-${id}`,
    title: "",
    ...(id === "tb2" && { program: { key: "nvim", name: "Neovim", agent: false } }),
  }))

  it("starts new work on the computer of the shown terminal, in its own project only", () => {
    const other: ProjectGroup = { ...group([]), key: "blog", members: [member("prj_blog", LOCAL, null)] }

    expect(newWorkMember(group([]), project)).toBe(there)
    expect(newWorkMember(group([]), plain)).toBe(here)
    expect(newWorkMember(group([]), plain, MINI)).toBe(there)
    expect(newWorkMember(other, project)).toBe(other.members[0])
  })

  it("lists the tabs of project spaces that hold no session, numbered by themselves, with their checkout", () => {
    expect(projectTerminals([group([])], [plain, project], panes)).toMatchObject([
      { tabId: "mini/tb1", title: "Terminal 1", program: "Terminal", active: false },
      { tabId: "mini/tb2", title: "Terminal 2", program: "Neovim", active: true, projectKey: "shop", member: there },
    ])
    expect(placeOfSpace([group([])], { id: "vibest-prj_here", machine: null })?.member).toBe(here)
    expect(placeOfSpace([group([])], plain)).toBeNull()
  })

  it("leaves out a terminal that a session names as its place before the terminal has its label", () => {
    const { session, ...rest } = sessionOf({ environmentId: MINI })

    const started = {
      ...rest,
      session: { ...session, terminal: { runtime: "hc", target: { address: "t-tb1" } } } as const,
    }

    expect(projectTerminals([group([started])], [project], panes).map((t) => t.tabId)).toEqual(["mini/tb2"])
  })
})
