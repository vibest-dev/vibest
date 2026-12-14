import { describe, expect, it } from "vitest"

import {
  activateProjectTab,
  closeProjectTab,
  EMPTY_PROJECT_TABS,
  entryTabKey,
  findProjectForSessionId,
  isClosableEntry,
  lastActiveProjectTab,
  parseProjectTabs,
  previousProjectTab,
  projectTabAtIndex,
  projectTabList,
  pruneProjectTabs,
  serializeProjectTabs,
  type SessionTabEntry,
  sessionTabKey,
} from "./project-tabs.ts"

const session = (id: string, title = id, machine = "local", topLevel = true): SessionTabEntry => ({
  kind: "session",
  machine,
  sessionId: id,
  title,
  topLevel,
  running: true,
})

describe("project-tabs", () => {
  it("tracks open tabs independently per project, preserves tab order, and keeps extras after top-level sessions", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", session("s1", "Main"))
    state = activateProjectTab(state, "proj-a", session("sub1", "Helper", "local", false))
    state = activateProjectTab(state, "proj-a", session("s2", "Worker"))
    state = activateProjectTab(state, "proj-b", session("b1", "API"))
    state = activateProjectTab(state, "proj-a", session("s1", "Main renamed"))

    const listA = projectTabList(state, "proj-a")
    const listB = projectTabList(state, "proj-b")

    expect(listA.entries).toEqual([
      session("s1", "Main renamed"),
      session("s2", "Worker"),
      session("sub1", "Helper", "local", false),
    ])
    expect(listA.activeKey).toBe(sessionTabKey("local", "s1"))
    expect(listA.mru).toEqual([
      sessionTabKey("local", "s1"),
      sessionTabKey("local", "s2"),
      sessionTabKey("local", "sub1"),
    ])

    expect(listB.entries).toEqual([session("b1", "API")])
    expect(listB.activeKey).toBe(sessionTabKey("local", "b1"))
  })

  it("evicts least-recently-used non-active subagents on overflow without evicting top-level sessions", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", session("s1"), 3)
    state = activateProjectTab(state, "proj-a", session("sub1", "Sub 1", "local", false), 3)
    state = activateProjectTab(state, "proj-a", session("sub2", "Sub 2", "local", false), 3)
    state = activateProjectTab(state, "proj-a", session("sub1", "Sub 1", "local", false), 3)
    state = activateProjectTab(state, "proj-a", session("sub3", "Sub 3", "local", false), 3)

    expect(projectTabList(state, "proj-a").entries.map(entryTabKey)).toEqual([
      sessionTabKey("local", "s1"),
      sessionTabKey("local", "sub1"),
      sessionTabKey("local", "sub3"),
    ])
    expect(projectTabList(state, "proj-a").activeKey).toBe(sessionTabKey("local", "sub3"))
  })

  it("closes subagent tabs with adjacent neighbor focus, while refusing to close top-level sessions", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", session("s1"))
    state = activateProjectTab(state, "proj-a", session("sub1", "Sub 1", "local", false))

    const refusedTop = closeProjectTab(state, "proj-a", sessionTabKey("local", "s1"))

    expect(refusedTop.focus).toBeNull()
    expect(projectTabList(refusedTop.next, "proj-a").entries).toHaveLength(2)

    const closedSub = closeProjectTab(state, "proj-a", sessionTabKey("local", "sub1"))

    expect(closedSub.focus).toEqual(session("s1"))
    expect(projectTabList(closedSub.next, "proj-a").activeKey).toBe(sessionTabKey("local", "s1"))
    expect(projectTabList(closedSub.next, "proj-a").entries).toEqual([session("s1")])
  })

  it("auto-includes all live top-level sessions in stable order while preserving subagent tabs", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", session("s2", "Second"))
    state = activateProjectTab(state, "proj-a", session("sub1", "Subagent", "local", false))

    const synced = pruneProjectTabs(state, {
      sessions: [
        {
          projectKey: "proj-a",
          machine: "local",
          sessionId: "s1",
          title: "First",
          isTop: true,
          running: true,
          parentId: null,
        },
        {
          projectKey: "proj-a",
          machine: "local",
          sessionId: "s2",
          title: "Second live",
          isTop: true,
          running: true,
          parentId: null,
        },
        {
          projectKey: "proj-a",
          machine: "mac-mini",
          sessionId: "r1",
          title: "Remote",
          isTop: true,
          running: true,
          parentId: null,
        },
        {
          projectKey: "proj-a",
          machine: "local",
          sessionId: "sub1",
          title: "Subagent",
          isTop: false,
          running: true,
          parentId: "s2",
        },
      ],
      loadedSessionMachines: new Set(["local", "mac-mini"]),
    })

    expect(projectTabList(synced, "proj-a").entries).toEqual([
      session("s2", "Second live"),
      session("s1", "First"),
      session("r1", "Remote", "mac-mini"),
      session("sub1", "Subagent", "local", false),
    ])
  })

  it("resolves MRU, 1-based lookup, and the project of a session", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", session("s1"))
    state = activateProjectTab(state, "proj-a", session("s2"))

    expect(previousProjectTab(state, "proj-a")).toEqual(session("s1"))
    expect(lastActiveProjectTab(state, "proj-a")).toEqual(session("s2"))
    expect(projectTabAtIndex(state, "proj-a", 1)).toEqual(session("s1"))
    expect(projectTabAtIndex(state, "proj-a", 2)).toEqual(session("s2"))
    expect(findProjectForSessionId(state, "s1")).toBe("proj-a")
  })

  it("round-trips session entries through JSON", () => {
    const state = activateProjectTab(EMPTY_PROJECT_TABS, "proj-a", session("s1", "Main"))

    expect(parseProjectTabs(serializeProjectTabs(state))).toEqual(state)
  })

  it("keeps a stopped root conversation's tab, closable, and gives none to a stopped one it never had", () => {
    const state = activateProjectTab(EMPTY_PROJECT_TABS, "proj-a", session("s1", "First"))

    const pruned = pruneProjectTabs(state, {
      sessions: [
        {
          projectKey: "proj-a",
          machine: "local",
          sessionId: "s1",
          title: "First",
          isTop: true,
          running: false,
          parentId: null,
        },
        {
          projectKey: "proj-a",
          machine: "local",
          sessionId: "s2",
          title: "Old",
          isTop: true,
          running: false,
          parentId: null,
        },
      ],
      loadedSessionMachines: new Set(["local"]),
    })

    const stopped = { ...session("s1", "First"), running: false }

    expect(projectTabList(pruned, "proj-a").entries).toEqual([stopped])
    expect(isClosableEntry(stopped)).toBe(true)
    expect(isClosableEntry(session("s1"))).toBe(false)
    expect(
      projectTabList(closeProjectTab(pruned, "proj-a", sessionTabKey("local", "s1")).next, "proj-a").entries,
    ).toEqual([])
    expect(parseProjectTabs(serializeProjectTabs(pruned))).toEqual(pruned)
  })

  it("drops a stopped sub-agent's tab, which has nothing to show", () => {
    const state = activateProjectTab(EMPTY_PROJECT_TABS, "proj-a", { ...session("s2", "Child"), topLevel: false })

    const pruned = pruneProjectTabs(state, {
      sessions: [
        {
          projectKey: "proj-a",
          machine: "local",
          sessionId: "s2",
          title: "Child",
          isTop: false,
          running: false,
          parentId: "s1",
        },
      ],
      loadedSessionMachines: new Set(["local"]),
    })

    expect(projectTabList(pruned, "proj-a").entries).toEqual([])
  })

  it("prunes dead sessions missing from liveSessions and falls back activeKey to the remaining live tab", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-agyx", session("ses_live", "main", "mac-mini"))
    state = activateProjectTab(state, "proj-agyx", session("ses_dead", "Vibest/agyx", "local"))

    const pruned = pruneProjectTabs(state, {
      sessions: [
        {
          projectKey: "proj-agyx",
          machine: "mac-mini",
          sessionId: "ses_live",
          title: "main",
          isTop: true,
          running: true,
          parentId: null,
        },
      ],
      loadedSessionMachines: new Set(["local", "mac-mini"]),
    })

    expect(projectTabList(pruned, "proj-agyx").entries).toEqual([session("ses_live", "main", "mac-mini")])
    expect(projectTabList(pruned, "proj-agyx").activeKey).toBe(sessionTabKey("mac-mini", "ses_live"))
  })

  it("drops a promoted child once its parent is running again and selects that parent", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", session("parent", "Parent"))
    state = activateProjectTab(state, "proj-a", session("other", "Other"))
    state = activateProjectTab(state, "proj-a", session("child", "Child"))

    const pruned = pruneProjectTabs(state, {
      sessions: [
        {
          projectKey: "proj-a",
          machine: "local",
          sessionId: "parent",
          title: "Parent",
          isTop: true,
          running: true,
          parentId: null,
        },
        {
          projectKey: "proj-a",
          machine: "local",
          sessionId: "other",
          title: "Other",
          isTop: true,
          running: true,
          parentId: null,
        },
        {
          projectKey: "proj-a",
          machine: "local",
          sessionId: "child",
          title: "Child",
          isTop: false,
          running: true,
          parentId: "parent",
        },
      ],
      loadedSessionMachines: new Set(["local"]),
    })

    const list = projectTabList(pruned, "proj-a")

    expect(list.entries.map((entry) => entry.sessionId)).toEqual(["parent", "other"])
    expect(list.activeKey).toBe(sessionTabKey("local", "parent"))
    expect(projectTabAtIndex(pruned, "proj-a", 3)).toBeNull()
  })

  it("closes a running top-level tab when forced and suppresses re-adding it while closing", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", session("s1", "First"))
    state = activateProjectTab(state, "proj-a", session("s2", "Second"))

    const closed = closeProjectTab(state, "proj-a", sessionTabKey("local", "s2"), true)

    expect(closed.focus).toEqual(session("s1", "First"))
    expect(projectTabList(closed.next, "proj-a").entries).toEqual([session("s1", "First")])

    const pruned = pruneProjectTabs(closed.next, {
      sessions: [
        {
          projectKey: "proj-a",
          machine: "local",
          sessionId: "s1",
          title: "First",
          isTop: true,
          running: true,
          parentId: null,
        },
        {
          projectKey: "proj-a",
          machine: "local",
          sessionId: "s2",
          title: "Second",
          isTop: true,
          running: true,
          parentId: null,
        },
      ],
      loadedSessionMachines: new Set(["local"]),
      closing: new Set([sessionTabKey("local", "s2")]),
    })

    expect(projectTabList(pruned, "proj-a").entries).toEqual([session("s1", "First")])
  })

  it("finds a project from either a bare tab session id or a machine-qualified remote session id", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-remote", {
      kind: "session",
      machine: "mac-mini",
      sessionId: "mac-mini/ses_remote",
      title: "Remote",
      topLevel: true,
      running: true,
    })

    expect(findProjectForSessionId(state, "ses_remote", "mac-mini")).toBe("proj-remote")
    expect(findProjectForSessionId(state, "mac-mini/ses_remote", "mac-mini")).toBe("proj-remote")
    expect(findProjectForSessionId(state, "ses_remote", "local")).toBeNull()
  })
})
