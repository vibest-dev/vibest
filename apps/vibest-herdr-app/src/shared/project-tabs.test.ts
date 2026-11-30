import { describe, expect, it } from "vitest"

import {
  activateProjectTab,
  closeProjectTab,
  EMPTY_PROJECT_TABS,
  entryTabKey,
  findProjectForSessionId,
  lastActiveProjectTab,
  parseProjectTabs,
  previousProjectTab,
  projectTabAtIndex,
  projectTabList,
  pruneProjectTabs,
  serializeProjectTabs,
  sessionTabKey,
  type SessionTabEntry,
} from "./project-tabs.ts"

const entry = (id: string, title = id, machine = "local", subagent = false): SessionTabEntry => ({
  machine,
  sessionId: id,
  title,
  subagent,
})

describe("project-tabs", () => {
  it("tracks open tabs independently per project, preserves tab order, and keeps subagents after tops", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", entry("s1", "Main"))
    state = activateProjectTab(state, "proj-a", entry("sub1", "Helper", "local", true))
    state = activateProjectTab(state, "proj-a", entry("s2", "Worker"))
    state = activateProjectTab(state, "proj-b", entry("b1", "API"))
    state = activateProjectTab(state, "proj-a", entry("s1", "Main renamed"))

    const listA = projectTabList(state, "proj-a")
    const listB = projectTabList(state, "proj-b")

    expect(listA.entries).toEqual([
      entry("s1", "Main renamed"),
      entry("s2", "Worker"),
      entry("sub1", "Helper", "local", true),
    ])
    expect(listA.activeKey).toBe(sessionTabKey("local", "s1"))
    expect(listA.mru).toEqual([
      sessionTabKey("local", "s1"),
      sessionTabKey("local", "s2"),
      sessionTabKey("local", "sub1"),
    ])

    expect(listB.entries).toEqual([entry("b1", "API")])
    expect(listB.activeKey).toBe(sessionTabKey("local", "b1"))
  })

  it("evicts least-recently-used non-active subagents on overflow without ever evicting top-level tabs", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", entry("s1"), 3)
    state = activateProjectTab(state, "proj-a", entry("sub1", "Sub 1", "local", true), 3)
    state = activateProjectTab(state, "proj-a", entry("sub2", "Sub 2", "local", true), 3)
    state = activateProjectTab(state, "proj-a", entry("sub1", "Sub 1", "local", true), 3)
    state = activateProjectTab(state, "proj-a", entry("sub3", "Sub 3", "local", true), 3)

    expect(projectTabList(state, "proj-a").entries.map(entryTabKey)).toEqual([
      sessionTabKey("local", "s1"),
      sessionTabKey("local", "sub1"),
      sessionTabKey("local", "sub3"),
    ])
    expect(projectTabList(state, "proj-a").activeKey).toBe(sessionTabKey("local", "sub3"))
  })

  it("closes subagent tabs and focuses the adjacent tab in the same project, while refusing to close top-level tabs", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", entry("s1"))
    state = activateProjectTab(state, "proj-a", entry("s2"))
    state = activateProjectTab(state, "proj-a", entry("sub1", "Sub 1", "local", true))
    state = activateProjectTab(state, "proj-a", entry("sub2", "Sub 2", "local", true))

    const refusedTop = closeProjectTab(state, "proj-a", sessionTabKey("local", "s1"))

    expect(refusedTop.focus).toBeNull()
    expect(projectTabList(refusedTop.next, "proj-a").entries).toHaveLength(4)

    const closedLastSub = closeProjectTab(state, "proj-a", sessionTabKey("local", "sub2"))

    expect(closedLastSub.focus).toEqual(entry("sub1", "Sub 1", "local", true))
    expect(projectTabList(closedLastSub.next, "proj-a").activeKey).toBe(sessionTabKey("local", "sub1"))

    const closedOnlySub = closeProjectTab(closedLastSub.next, "proj-a", sessionTabKey("local", "sub1"))

    expect(closedOnlySub.focus).toEqual(entry("s2"))
    expect(projectTabList(closedOnlySub.next, "proj-a").activeKey).toBe(sessionTabKey("local", "s2"))
    expect(projectTabList(closedOnlySub.next, "proj-a").entries).toEqual([entry("s1"), entry("s2")])
  })

  it("keeps active tab unchanged when closing an inactive subagent tab", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", entry("s1"))
    state = activateProjectTab(state, "proj-a", entry("sub1", "Sub 1", "local", true))
    state = activateProjectTab(state, "proj-a", entry("s1"))

    const closed = closeProjectTab(state, "proj-a", sessionTabKey("local", "sub1"))

    expect(closed.focus).toBeNull()
    expect(projectTabList(closed.next, "proj-a").activeKey).toBe(sessionTabKey("local", "s1"))
    expect(projectTabList(closed.next, "proj-a").entries).toEqual([entry("s1")])
  })

  it("resolves previous MRU tab, last active tab, 1-based tab index, and session project lookup", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", entry("s1"))

    expect(previousProjectTab(state, "proj-a")).toBeNull()
    expect(lastActiveProjectTab(state, "proj-a")).toEqual(entry("s1"))

    state = activateProjectTab(state, "proj-a", entry("s2", "Remote", "mac-mini"))
    state = activateProjectTab(state, "proj-a", entry("s1"))

    expect(previousProjectTab(state, "proj-a")).toEqual(entry("s2", "Remote", "mac-mini"))
    expect(lastActiveProjectTab(state, "proj-a")).toEqual(entry("s1"))
    expect(projectTabAtIndex(state, "proj-a", 1)).toEqual(entry("s1"))
    expect(projectTabAtIndex(state, "proj-a", 2)).toEqual(entry("s2", "Remote", "mac-mini"))
    expect(projectTabAtIndex(state, "proj-a", 0)).toBeNull()
    expect(projectTabAtIndex(state, "proj-a", 3)).toBeNull()
    expect(findProjectForSessionId(state, "s2")).toBe("proj-a")
    expect(findProjectForSessionId(state, "missing")).toBeNull()
  })

  it("auto-includes all live top-level sessions in stable order while keeping subagents after tops", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", entry("s2", "Second"))
    state = activateProjectTab(state, "proj-a", entry("sub1", "Subagent", "local", true))

    const synced = pruneProjectTabs(state, {
      sessions: [
        { projectKey: "proj-a", machine: "local", sessionId: "s1", title: "First", isTop: true },
        { projectKey: "proj-a", machine: "local", sessionId: "s2", title: "Second live", isTop: true },
        { projectKey: "proj-a", machine: "mac-mini", sessionId: "r1", title: "Remote", isTop: true },
        { projectKey: "proj-a", machine: "local", sessionId: "sub1", title: "Subagent", isTop: false },
        { projectKey: "proj-a", machine: "local", sessionId: "sub2", title: "Unopened sub", isTop: false },
        { projectKey: "proj-b", machine: "local", sessionId: "b1", title: "Brand new project", isTop: true },
      ],
      loadedSessionMachines: new Set(["local", "mac-mini"]),
    })

    expect(projectTabList(synced, "proj-a").entries).toEqual([
      entry("s2", "Second live"),
      entry("s1", "First"),
      entry("r1", "Remote", "mac-mini"),
      entry("sub1", "Subagent", "local", true),
    ])
    expect(projectTabList(synced, "proj-a").activeKey).toBe(sessionTabKey("local", "sub1"))
    expect(projectTabList(synced, "proj-b").entries).toEqual([entry("b1", "Brand new project")])
    expect(projectTabList(synced, "proj-b").activeKey).toBe(sessionTabKey("local", "b1"))
  })

  it("never wipes persisted sessions before their machine feed loads and prunes ended sessions once loaded", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", entry("s1", "Old local", "local"))
    state = activateProjectTab(state, "proj-a", entry("s2", "Ended local", "local"))
    state = activateProjectTab(state, "proj-a", entry("r1", "Remote", "mac-mini"))

    const beforeLoad = pruneProjectTabs(state, {
      sessions: [],
      loadedSessionMachines: new Set(),
    })

    expect(projectTabList(beforeLoad, "proj-a").entries).toEqual([
      entry("s1", "Old local", "local"),
      entry("s2", "Ended local", "local"),
      entry("r1", "Remote", "mac-mini"),
    ])

    const afterLocalOnly = pruneProjectTabs(state, {
      sessions: [{ projectKey: "proj-a", machine: "local", sessionId: "s1", title: "Fresh local", isTop: true }],
      loadedSessionMachines: new Set(["local"]),
    })

    expect(projectTabList(afterLocalOnly, "proj-a").entries).toEqual([
      entry("s1", "Fresh local", "local"),
      entry("r1", "Remote", "mac-mini"),
    ])
    expect(projectTabList(afterLocalOnly, "proj-a").activeKey).toBe(sessionTabKey("mac-mini", "r1"))
  })

  it("round-trips through JSON and ignores malformed persisted input", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", entry("s1", "Main"))
    state = activateProjectTab(state, "proj-a", entry("sub1", "Helper", "local", true))
    state = activateProjectTab(state, "proj-b", entry("r1", "Remote", "mac-mini"))

    expect(parseProjectTabs(serializeProjectTabs(state))).toEqual(state)
    expect(parseProjectTabs(null)).toEqual(EMPTY_PROJECT_TABS)
    expect(parseProjectTabs("{bad json")).toEqual(EMPTY_PROJECT_TABS)
    expect(parseProjectTabs(JSON.stringify({ byProject: { empty: { entries: [] } } }))).toEqual(EMPTY_PROJECT_TABS)
  })
})
