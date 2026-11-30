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

const entry = (id: string, title = id, machine = "local"): SessionTabEntry => ({
  machine,
  sessionId: id,
  title,
})

describe("project-tabs", () => {
  it("tracks open tabs independently per project and preserves tab order on re-focus", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", entry("s1", "Main"))
    state = activateProjectTab(state, "proj-a", entry("s2", "Worker"))
    state = activateProjectTab(state, "proj-b", entry("b1", "API"))
    state = activateProjectTab(state, "proj-a", entry("s1", "Main renamed"))

    const listA = projectTabList(state, "proj-a")
    const listB = projectTabList(state, "proj-b")

    expect(listA.entries).toEqual([entry("s1", "Main renamed"), entry("s2", "Worker")])
    expect(listA.activeKey).toBe(sessionTabKey("local", "s1"))
    expect(listA.mru).toEqual([sessionTabKey("local", "s1"), sessionTabKey("local", "s2")])

    expect(listB.entries).toEqual([entry("b1", "API")])
    expect(listB.activeKey).toBe(sessionTabKey("local", "b1"))
  })

  it("caps open tabs per project by evicting the least-recently-used non-active tab", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", entry("s1"), 3)
    state = activateProjectTab(state, "proj-a", entry("s2"), 3)
    state = activateProjectTab(state, "proj-a", entry("s3"), 3)
    state = activateProjectTab(state, "proj-a", entry("s1"), 3)
    state = activateProjectTab(state, "proj-a", entry("s4"), 3)

    expect(projectTabList(state, "proj-a").entries.map(entryTabKey)).toEqual([
      sessionTabKey("local", "s1"),
      sessionTabKey("local", "s3"),
      sessionTabKey("local", "s4"),
    ])
    expect(projectTabList(state, "proj-a").activeKey).toBe(sessionTabKey("local", "s4"))
  })

  it("focuses the right neighbor or left neighbor within the same project on close", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", entry("s1"))
    state = activateProjectTab(state, "proj-a", entry("s2"))
    state = activateProjectTab(state, "proj-a", entry("s3"))
    state = activateProjectTab(state, "proj-b", entry("b1"))
    state = activateProjectTab(state, "proj-a", entry("s1"))

    const closedFirst = closeProjectTab(state, "proj-a", sessionTabKey("local", "s1"))

    expect(closedFirst.focus).toEqual(entry("s2"))
    expect(projectTabList(closedFirst.next, "proj-a").activeKey).toBe(sessionTabKey("local", "s2"))
    expect(projectTabList(closedFirst.next, "proj-b").entries).toEqual([entry("b1")])

    const activeLast = activateProjectTab(closedFirst.next, "proj-a", entry("s3"))
    const closedLast = closeProjectTab(activeLast, "proj-a", sessionTabKey("local", "s3"))

    expect(closedLast.focus).toEqual(entry("s2"))

    const closedOnly = closeProjectTab(closedLast.next, "proj-a", sessionTabKey("local", "s2"))

    expect(closedOnly.focus).toBeNull()
    expect(projectTabList(closedOnly.next, "proj-a").entries).toEqual([])
    expect(projectTabList(closedOnly.next, "proj-b").entries).toEqual([entry("b1")])
  })

  it("keeps active tab unchanged when closing an inactive tab", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", entry("s1"))
    state = activateProjectTab(state, "proj-a", entry("s2"))

    const closed = closeProjectTab(state, "proj-a", sessionTabKey("local", "s1"))

    expect(closed.focus).toBeNull()
    expect(projectTabList(closed.next, "proj-a").activeKey).toBe(sessionTabKey("local", "s2"))
    expect(projectTabList(closed.next, "proj-a").entries).toEqual([entry("s2")])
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
      sessions: [{ projectKey: "proj-a", machine: "local", sessionId: "s1", title: "Fresh local" }],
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
    state = activateProjectTab(state, "proj-b", entry("r1", "Remote", "mac-mini"))

    expect(parseProjectTabs(serializeProjectTabs(state))).toEqual(state)
    expect(parseProjectTabs(null)).toEqual(EMPTY_PROJECT_TABS)
    expect(parseProjectTabs("{bad json")).toEqual(EMPTY_PROJECT_TABS)
    expect(parseProjectTabs(JSON.stringify({ byProject: { empty: { entries: [] } } }))).toEqual(EMPTY_PROJECT_TABS)
  })
})
