import { describe, expect, it } from "vitest"

import { agentTree, awayNote, extraLinks, groupAgents, groupKey, mainSession, projectGroups } from "./project-groups.ts"
import { mockState } from "./vibest-mock.ts"
import { LOCAL, loudest, type VibestProject, type VibestSession } from "./vibest-model.ts"

const NOW = 1_800_000_000_000

const base: VibestProject = {
  id: "x",
  machine: LOCAL,
  directory: "/a/b",
  activity: "idle",
  repositories: [],
  openAttention: 0,
}

describe("groupKey", () => {
  it("is the identity for one repository and the sorted identities for several", () => {
    expect(groupKey({ ...base, repositories: [{ path: "/a/b", identity: "github.com/o/r" }] })).toBe("github.com/o/r")
    expect(
      groupKey({
        ...base,
        repositories: [
          { path: "/a/b/2", identity: "h/z" },
          { path: "/a/b/1", identity: "h/a" },
        ],
      }),
    ).toBe("h/a+h/z")
  })

  it("falls back to machine and folder when a repository has no remote, or there is none", () => {
    expect(groupKey({ ...base, repositories: [{ path: "/a/b", identity: null }] })).toBe("local:/a/b")
    expect(groupKey({ ...base, machine: "mini" })).toBe("mini:/a/b")
  })
})

describe("projectGroups", () => {
  const groups = projectGroups(mockState(NOW))
  const byLabel = (label: string) => groups.find((g) => g.label === label && g.members[0]?.project.id !== "p-fork")

  it("merges one repository across machines, this machine first", () => {
    const vibest = groups.find((g) => g.key === "github.com/acme/vibest")

    expect(vibest?.members.map((m) => m.machine)).toEqual([LOCAL, "mac-mini"])
    expect(vibest?.label).toBe("acme/vibest")
    expect(vibest?.activity).toBe("working")
  })

  it("merges a project of several repositories however each machine lists them, and not one with another repository", () => {
    const web = { path: "/w", identity: "h/web" }
    const api = { path: "/a", identity: "h/api" }
    const here: VibestProject = { ...base, id: "here", repositories: [web, api] }

    const there: VibestProject = {
      ...base,
      id: "there",
      machine: "mini",
      repositories: [api, web, { ...web, path: "/w2" }],
    }

    const more: VibestProject = {
      ...base,
      id: "more",
      machine: "air",
      repositories: [api, web, { path: "/d", identity: "h/docs" }],
    }

    const merged = projectGroups({
      projects: [there, more, here],
      sessions: [],
      machines: [],
      machineKind: null,
      note: "",
    })

    expect(merged.map((g) => [g.key, g.members.map((m) => m.project.id)])).toEqual([
      ["h/api+h/web", ["here", "there"]],
      ["h/api+h/docs+h/web", ["more"]],
    ])
  })

  it("keeps a fork apart from its upstream, and names both by owner when their names clash", () => {
    const fork = groups.find((g) => g.key === "github.com/me/vibest")

    expect(fork?.members).toHaveLength(1)
    expect(fork?.label).toBe("me/vibest")
  })

  it("names a project the way its folder spells it when the folder is the repository's name", () => {
    const labelOf = (directory: string, identity: string): string | undefined =>
      projectGroups({
        projects: [{ ...base, directory, repositories: [{ path: directory, identity }] }],
        sessions: [],
        machineKind: null,
        machines: [],
        note: "",
      })[0]?.label

    expect(labelOf("/work/MyRepo", "github.com/acme/myrepo")).toBe("MyRepo")
    expect(labelOf("/work/shop-fix", "github.com/acme/shop")).toBe("shop")
  })

  it("names a multi-repository project after its folder and a remote-less one after its folder", () => {
    expect(byLabel("shop")?.key).toBe("git.example.com/shop/api+git.example.com/shop/web")
    expect(byLabel("notes")?.key).toBe("local:/Users/me/notes")
  })

  it("lists every machine's sessions newest first, and only shown root conversations as tops", () => {
    const vibest = groups.find((g) => g.key === "github.com/acme/vibest")

    expect(vibest?.sessions.map((s) => s.name)).toEqual([
      "entry",
      "Loopback WebSocket for Watch",
      "Fix slow session list",
      "Review web hub PR",
      "entry",
    ])
    expect(vibest?.tops).toEqual([])
  })

  it("takes the loudest activity vibestd reports for the members", () => {
    expect(byLabel("shop")?.activity).toBe("blocked")
  })
})

describe("awayNote", () => {
  const far = (machine: string): VibestProject => ({
    ...base,
    id: `p-${machine}`,
    machine,
    directory: "/srv/tool",
    repositories: [{ path: "/srv/tool", identity: "h/tool" }],
  })

  it("lists a project that only a remote machine has, and says where it is", () => {
    const [only] = projectGroups({ ...mockState(NOW), projects: [far("ant6")], sessions: [] })

    expect([only?.label, only?.members.map((m) => m.machine), awayNote(only!)]).toEqual(["tool", ["ant6"], "On ant6"])
  })

  it("says nothing for a project this machine has, whether or not another machine has it too", () => {
    const [mixed] = projectGroups({ ...mockState(NOW), projects: [far("ant6"), far(LOCAL)], sessions: [] })
    const [here] = projectGroups({ ...mockState(NOW), projects: [far(LOCAL)], sessions: [] })

    expect(awayNote(mixed!)).toBeNull()
    expect(awayNote(here!)).toBeNull()
  })
})

describe("loudest", () => {
  it("ranks blocked, working, done, idle", () => {
    expect(loudest(["idle", "done"])).toBe("done")
    expect(loudest(["working", "blocked"])).toBe("blocked")
    expect(loudest([])).toBe("idle")
  })
})

describe("mainSession", () => {
  const root = (id: string, lastActive: number, terminal: string | null): VibestSession => ({
    ...mockState(NOW).sessions[0]!,
    id,
    parentId: null,
    lastActive,
    terminal,
  })

  it("is the newest root conversation, preferring one with a terminal", () => {
    expect(mainSession([root("old", 1, "t1"), root("new", 2, null)])?.id).toBe("old")
    expect(mainSession([root("old", 1, "t1"), root("new", 2, "t2")])?.id).toBe("new")
    expect(mainSession([{ ...root("far", 3, "t3"), machine: "mac-mini" }, root("here", 1, "t1")])?.id).toBe("here")
    expect(mainSession([{ ...root("child", 3, "t3"), parentId: "old" }])).toBeNull()
  })
})

describe("agentTree", () => {
  const s = (id: string, parentId: string | null): VibestSession => ({ ...mockState(NOW).sessions[0]!, id, parentId })

  it("lists only the sessions under one conversation, each nested under its parent", () => {
    const rows = agentTree([s("a", "main"), s("b", null), s("b1", "b"), s("a1", "a"), s("a11", "a1")], "main")

    expect(rows.map((r) => [r.session.id, r.depth])).toEqual([
      ["a", 0],
      ["a1", 1],
      ["a11", 2],
    ])
  })
})

describe("groupAgents", () => {
  const s = (id: string, machine: string, parentId: string | null, lastActive: number): VibestSession => ({
    ...mockState(NOW).sessions[0]!,
    id,
    machine,
    parentId,
    lastActive,
    terminal: "t1",
  })

  it("shows the agents under the chosen root conversation, across machines, and nothing without one", () => {
    const state = {
      ...mockState(NOW),
      projects: [
        { ...base, id: "p", machine: LOCAL, repositories: [{ path: "/a", identity: "h/r" }] },
        { ...base, id: "p", machine: "mac-mini", repositories: [{ path: "/a", identity: "h/r" }] },
      ],
      sessions: [
        { ...s("main", LOCAL, null, 9), projectId: "p" },
        { ...s("helper", LOCAL, "main", 8), projectId: "p" },
        { ...s("remote-child", "mac-mini", "helper", 7), projectId: "p" },
        { ...s("remote-root", "mac-mini", null, 6), projectId: "p" },
      ],
    }

    const [group] = projectGroups(state)

    expect(group?.tops.map((t) => t.id)).toEqual(["main", "remote-root"])
    expect(groupAgents(group!, group!.tops[0]!).map((r) => [r.session.id, r.depth])).toEqual([
      ["helper", 0],
      ["remote-child", 1],
    ])
    expect(groupAgents(group!, group!.tops[1]!)).toEqual([])
    expect(groupAgents(group!, null)).toEqual([])
  })
})

describe("extraLinks", () => {
  const s = (id: string, parentId: string | null, to: string[]): VibestSession => ({
    ...mockState(NOW).sessions[0]!,
    id,
    name: id.toUpperCase(),
    parentId,
    to,
  })

  it("names the sessions a session may message beyond its parent and children", () => {
    const sessions = [s("main", null, ["a"]), s("a", "main", ["main", "a1", "b", "gone-session"]), s("a1", "a", ["a"])]

    expect(extraLinks(sessions[1]!, [...sessions, s("b", "main", [])])).toEqual(["B", "gone-ses"])
    expect(extraLinks(sessions[0]!, sessions)).toEqual([])
  })
})
