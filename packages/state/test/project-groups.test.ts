import { describe, expect, it } from "vitest"

import {
  DEVBOX,
  LOCAL,
  MINI,
  mockState,
  projectOf,
  type ProjectFields,
  type SessionFields,
  sessionOf,
} from "../fakes/vibest-mock.ts"
import {
  agentTree,
  extraLinks,
  fullName,
  groupAgents,
  groupKey,
  hasRepositories,
  mainSession,
  memberAt,
  otherEnvironments,
  projectGroups,
} from "../src/project-groups.ts"
import { loudest, type VibestProject, type VibestSession } from "../src/vibest-model.ts"

const NOW = 1_800_000_000_000

const base = (fields: ProjectFields = {}): VibestProject =>
  projectOf({ projectId: "x", environmentId: LOCAL, directory: "/a/b", ...fields })

describe("groupKey", () => {
  it("is the identity for one repository and the sorted identities for several", () => {
    expect(groupKey(base({ repositories: [{ path: "/a/b", identity: "github.com/o/r" }] }))).toBe("github.com/o/r")
    expect(
      groupKey(
        base({
          repositories: [
            { path: "/a/b/2", identity: "h/z" },
            { path: "/a/b/1", identity: "h/a" },
          ],
        }),
      ),
    ).toBe("h/a+h/z")
  })

  it("falls back to environment and folder when a repository has no remote, or there is none", () => {
    expect(groupKey(base({ repositories: [{ path: "/a/b", identity: null }] }))).toBe(`environment:${LOCAL}:/a/b`)
    expect(groupKey(base({ environmentId: MINI }))).toBe(`environment:${MINI}:/a/b`)
  })
})

describe("hasRepositories", () => {
  const notes = base({ projectId: "notes", directory: "/me/notes" })
  const site = base({ projectId: "site", directory: "/me/site", repositories: [{ path: "/me/site", identity: null }] })
  const groups = projectGroups({ ...mockState(NOW), projects: [notes, site], sessions: [] })
  const at = (folder: string) => memberAt(groups, null, folder)

  it("is false only for a project known to be a plain folder", () => {
    expect(hasRepositories(at("/me/notes/2026"))).toBe(false)
    expect(hasRepositories(at("/me/site"))).toBe(true)
    expect(hasRepositories(at("/me/notes-old"))).toBe(true)
    expect(hasRepositories(null)).toBe(true)
  })
})

describe("projectGroups", () => {
  it("merges a project of several repositories however each machine lists them, and not one with another repository", () => {
    const web = { path: "/w", identity: "h/web" }
    const api = { path: "/a", identity: "h/api" }
    const here = base({ projectId: "here", repositories: [web, api] })

    const there = base({ projectId: "there", environmentId: MINI, repositories: [api, web, { ...web, path: "/w2" }] })

    const more = base({
      projectId: "more",
      environmentId: DEVBOX,
      repositories: [api, web, { path: "/d", identity: "h/docs" }],
    })

    const merged = projectGroups({
      projects: [there, more, here],
      sessions: [],
      environments: [],
      localEnvironmentId: LOCAL,
      localKind: null,
      note: "",
    })

    expect(merged.map((g) => [g.key, g.members.map((m) => m.project.project.projectId)])).toEqual([
      ["h/api+h/web", ["here", "there"]],
      ["h/api+h/docs+h/web", ["more"]],
    ])
  })

  it("names a project the way its folder spells it when the folder is the repository's name", () => {
    const labelOf = (directory: string, identity: string): string | undefined =>
      projectGroups({
        projects: [base({ directory, repositories: [{ path: directory, identity }] })],
        sessions: [],
        localEnvironmentId: LOCAL,
        localKind: null,
        environments: [],
        note: "",
      })[0]?.label

    expect(labelOf("/work/MyRepo", "github.com/acme/myrepo")).toBe("MyRepo")
    expect(labelOf("/work/shop-fix", "github.com/acme/shop")).toBe("shop")
  })

  it("tells two folders of one name apart by their end, or by their machine, and keeps the name for the mark", () => {
    const at = (environmentId: string, directory: string): VibestProject =>
      base({ projectId: directory, environmentId, directory })

    const labels = (projects: VibestProject[]) =>
      projectGroups({ ...mockState(NOW), projects, sessions: [] })
        .filter((g) => g.name === "shop")
        .map((g) => [g.label, g.machine])

    const here = at(LOCAL, "/Users/me/code/a/shop")
    const there = at(MINI, "/Users/me/code/a/shop")

    expect(labels([here])).toEqual([["shop", null]])
    expect(labels([here, there])).toEqual([
      ["shop", null],
      ["shop", "mac-mini"],
    ])
    expect(labels([here, at(LOCAL, "/Users/me/code/b/shop")])).toEqual([
      ["…/a/shop", null],
      ["…/b/shop", null],
    ])
  })

  it("tells two repositories of one name apart by their owner on one machine, else by the machine", () => {
    const of = (owner: string, environmentId: string): VibestProject =>
      base({ projectId: owner, environmentId, repositories: [{ path: "/a/b", identity: `github.com/${owner}/shop` }] })

    const names = (...projects: VibestProject[]) =>
      projectGroups({ ...mockState(NOW), projects, sessions: [] }).map((g) => [g.name, fullName(g)])

    expect(names(of("acme", LOCAL), of("me", LOCAL))).toEqual([
      ["acme/shop", "acme/shop"],
      ["me/shop", "me/shop"],
    ])
    expect(names(of("acme", LOCAL), of("me", MINI))).toEqual([
      ["shop", "shop"],
      ["shop", "shop · mac-mini"],
    ])
  })
})

describe("otherEnvironments", () => {
  const far = (environmentId: string): VibestProject =>
    base({
      projectId: `p-${environmentId}`,
      environmentId,
      directory: "/srv/tool",
      repositories: [{ path: "/srv/tool", identity: "h/tool" }],
    })

  it("lists a project that only a remote machine has, and names that machine", () => {
    const [only] = projectGroups({ ...mockState(NOW), projects: [far(MINI)], sessions: [] })

    expect([only?.label, otherEnvironments(only!).map((m) => m.label)]).toEqual(["tool", ["mac-mini"]])
  })

  it("names the other machines of a project this machine has too, and none for one only here", () => {
    const [mixed] = projectGroups({ ...mockState(NOW), projects: [far(MINI), far(LOCAL)], sessions: [] })
    const [here] = projectGroups({ ...mockState(NOW), projects: [far(LOCAL)], sessions: [] })

    expect(otherEnvironments(mixed!).map((m) => m.label)).toEqual(["mac-mini"])
    expect(otherEnvironments(here!)).toEqual([])
  })
})

describe("loudest", () => {
  it("ranks blocked, error, working, done, idle", () => {
    expect(loudest(["idle", "working"])).toBe("working")
    expect(loudest(["working", "blocked"])).toBe("blocked")
    expect(loudest(["working", "done"])).toBe("working")
    expect(loudest(["idle", "done"])).toBe("done")
    expect(loudest(["done", "error"])).toBe("error")
    expect(loudest([])).toBe("idle")
  })
})

describe("mainSession", () => {
  const root = (sessionId: string, activeAt: number, address: string | null, fields: SessionFields = {}) =>
    sessionOf({ sessionId, parentSessionId: null, activeAt, address, ...fields })

  it("is the newest root conversation, preferring one with a terminal", () => {
    expect(mainSession([root("old", 1, "t1"), root("new", 2, null)])?.session.sessionId).toBe("old")
    expect(mainSession([root("old", 1, "t1"), root("new", 2, "t2")])?.session.sessionId).toBe("new")
    expect(mainSession([root("far", 3, "t3", { environmentId: MINI }), root("here", 1, "t1")])?.session.sessionId).toBe(
      "here",
    )
    expect(mainSession([root("child", 3, "t3", { parentSessionId: "old" })])).toBeNull()
  })
})

describe("the order of a project's agents", () => {
  it("is by creation, oldest first, whatever their titles and last activity are", () => {
    const state = {
      ...mockState(NOW),
      projects: [base()],
      sessions: [
        sessionOf({ sessionId: "b", projectId: "x", title: "Price list", createdAt: 2, activeAt: 9 }),
        sessionOf({ sessionId: "a", projectId: "x", title: "Stock levels", createdAt: 1, activeAt: 1 }),
      ],
    }

    expect(projectGroups(state)[0]?.tops.map((s) => s.session.sessionId)).toEqual(["a", "b"])
  })
})

describe("agentTree", () => {
  const s = (sessionId: string, parentSessionId: string | null): VibestSession =>
    sessionOf({ sessionId, parentSessionId })

  it("lists only the sessions under one conversation, each nested under its parent", () => {
    const rows = agentTree([s("a", "main"), s("b", null), s("b1", "b"), s("a1", "a"), s("a11", "a1")], {
      environmentId: LOCAL,
      sessionId: "main",
    })

    expect(rows.map((r) => [r.session.session.sessionId, r.depth])).toEqual([
      ["a", 0],
      ["a1", 1],
      ["a11", 2],
    ])
  })
})

describe("groupAgents", () => {
  const s = (
    sessionId: string,
    environmentId: string,
    parentSessionId: string | null,
    activeAt: number,
  ): VibestSession => sessionOf({ sessionId, projectId: "p", environmentId, parentSessionId, activeAt, address: "t1" })

  it("does not attach another owner’s children to a matching bare parent id", () => {
    const state = {
      ...mockState(NOW),
      projects: [
        base({ projectId: "p", environmentId: LOCAL, repositories: [{ path: "/a", identity: "h/r" }] }),
        base({ projectId: "p", environmentId: MINI, repositories: [{ path: "/a", identity: "h/r" }] }),
      ],
      sessions: [
        s("main", LOCAL, null, 9),
        s("helper", LOCAL, "main", 8),
        s("remote-child", MINI, "helper", 7),
        s("remote-root", MINI, null, 6),
        s("helper", MINI, "remote-root", 5),
      ],
    }

    const [group] = projectGroups(state)

    expect(group?.tops.map((t) => t.session.sessionId)).toEqual(["main", "remote-root"])
    expect(groupAgents(group!, group!.tops[0]!).map((r) => [r.session.session.sessionId, r.depth])).toEqual([
      ["helper", 0],
    ])
    expect(groupAgents(group!, group!.tops[1]!).map((r) => [r.session.session.sessionId, r.depth])).toEqual([
      ["helper", 0],
      ["remote-child", 1],
    ])
    expect(groupAgents(group!, null)).toEqual([])
  })
})

describe("extraLinks", () => {
  const s = (sessionId: string, parentSessionId: string | null, to: string[]): VibestSession =>
    sessionOf({
      sessionId,
      title: sessionId.toUpperCase(),
      parentSessionId,
      to: to.map((id) => ({ environmentId: LOCAL, sessionId: id })),
    })

  it("names the sessions a session may message beyond its parent and children", () => {
    const sessions = [s("main", null, ["a"]), s("a", "main", ["main", "a1", "b", "gone-session"]), s("a1", "a", ["a"])]

    expect(extraLinks(sessions[1]!, [...sessions, s("b", "main", [])])).toEqual(["B", "gone-ses"])
    expect(extraLinks(sessions[0]!, sessions)).toEqual([])
  })
})
