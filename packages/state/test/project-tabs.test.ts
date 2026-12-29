import { describe, expect, it } from "vitest"

import { environmentOf, LOCAL, MINI } from "../fakes/vibest-mock.ts"
import {
  activateProjectTab,
  closeProjectTab,
  EMPTY_PROJECT_TABS,
  entryTabKey,
  findProjectForSession,
  lastActiveProjectTab,
  type LiveProjectSession,
  parseProjectTabs,
  previousProjectTab,
  projectTabAtIndex,
  projectTabList,
  pruneProjectTabs,
  renameProjectTab,
  serializeProjectTabs,
  type SessionTabEntry,
  sessionTabKey,
  sessionTabLabel,
} from "../src/project-tabs.ts"
import { applyEvent, emptyState, pendingEnvironments, withInventory } from "../src/watch-state.ts"

const session = (id: string, title = id, environmentId = LOCAL, topLevel = true): SessionTabEntry => ({
  kind: "session",
  environmentId,
  sessionId: id,
  title,
  topLevel,
  running: true,
})

describe("project-tabs", () => {
  it("tracks open tabs independently per project, preserves tab order, and keeps extras after top-level sessions", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", session("s1", "Main"))
    state = activateProjectTab(state, "proj-a", session("sub1", "Helper", LOCAL, false))
    state = activateProjectTab(state, "proj-a", session("s2", "Worker"))
    state = activateProjectTab(state, "proj-b", session("b1", "API"))
    state = activateProjectTab(state, "proj-a", session("s1", "Main renamed"))

    const listA = projectTabList(state, "proj-a")
    const listB = projectTabList(state, "proj-b")

    expect(listA.entries).toEqual([
      session("s1", "Main renamed"),
      session("s2", "Worker"),
      session("sub1", "Helper", LOCAL, false),
    ])
    expect(listA.activeKey).toBe(sessionTabKey({ environmentId: LOCAL, sessionId: "s1" }))
    expect(listA.mru).toEqual([
      sessionTabKey({ environmentId: LOCAL, sessionId: "s1" }),
      sessionTabKey({ environmentId: LOCAL, sessionId: "s2" }),
      sessionTabKey({ environmentId: LOCAL, sessionId: "sub1" }),
    ])

    expect(listB.entries).toEqual([session("b1", "API")])
    expect(listB.activeKey).toBe(sessionTabKey({ environmentId: LOCAL, sessionId: "b1" }))
  })

  it("evicts least-recently-used non-active subagents on overflow without evicting top-level sessions", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", session("s1"), 3)
    state = activateProjectTab(state, "proj-a", session("sub1", "Sub 1", LOCAL, false), 3)
    state = activateProjectTab(state, "proj-a", session("sub2", "Sub 2", LOCAL, false), 3)
    state = activateProjectTab(state, "proj-a", session("sub1", "Sub 1", LOCAL, false), 3)
    state = activateProjectTab(state, "proj-a", session("sub3", "Sub 3", LOCAL, false), 3)

    expect(projectTabList(state, "proj-a").entries.map(entryTabKey)).toEqual([
      sessionTabKey({ environmentId: LOCAL, sessionId: "s1" }),
      sessionTabKey({ environmentId: LOCAL, sessionId: "sub1" }),
      sessionTabKey({ environmentId: LOCAL, sessionId: "sub3" }),
    ])
    expect(projectTabList(state, "proj-a").activeKey).toBe(sessionTabKey({ environmentId: LOCAL, sessionId: "sub3" }))
  })

  it("closes subagent tabs with adjacent neighbor focus, while refusing to close top-level sessions", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", session("s1"))
    state = activateProjectTab(state, "proj-a", session("sub1", "Sub 1", LOCAL, false))

    const refusedTop = closeProjectTab(state, "proj-a", sessionTabKey({ environmentId: LOCAL, sessionId: "s1" }))

    expect(refusedTop.focus).toBeNull()
    expect(projectTabList(refusedTop.next, "proj-a").entries).toHaveLength(2)

    const closedSub = closeProjectTab(state, "proj-a", sessionTabKey({ environmentId: LOCAL, sessionId: "sub1" }))

    expect(closedSub.focus).toEqual(session("s1"))
    expect(projectTabList(closedSub.next, "proj-a").activeKey).toBe(
      sessionTabKey({ environmentId: LOCAL, sessionId: "s1" }),
    )
    expect(projectTabList(closedSub.next, "proj-a").entries).toEqual([session("s1")])
  })

  it("auto-includes all live top-level sessions before later ones while preserving subagent tabs", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", session("s2", "Second"))
    state = activateProjectTab(state, "proj-a", session("sub1", "Subagent", LOCAL, false))

    const synced = pruneProjectTabs(state, {
      sessions: [
        {
          projectKey: "proj-a",
          environmentId: LOCAL,
          sessionId: "s1",
          title: "First",
          isTop: true,
          running: true,
          parentId: null,
        },
        {
          projectKey: "proj-a",
          environmentId: LOCAL,
          sessionId: "s2",
          title: "Second live",
          isTop: true,
          running: true,
          parentId: null,
        },
        {
          projectKey: "proj-a",
          environmentId: MINI,
          sessionId: "r1",
          title: "Remote",
          isTop: true,
          running: true,
          parentId: null,
        },
        {
          projectKey: "proj-a",
          environmentId: LOCAL,
          sessionId: "sub1",
          title: "Subagent",
          isTop: false,
          running: true,
          parentId: "s2",
        },
      ],
      pendingEnvironments: new Set(),
      downEnvironments: new Set(),
    })

    expect(projectTabList(synced, "proj-a").entries).toEqual([
      session("s1", "First"),
      session("s2", "Second live"),
      session("r1", "Remote", MINI),
      session("sub1", "Subagent", LOCAL, false),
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
    expect(findProjectForSession(state, session("s1"))).toBe("proj-a")
  })

  it("round-trips session entries through JSON", () => {
    const state = activateProjectTab(EMPTY_PROJECT_TABS, "proj-a", session("s1", "Main"))

    expect(parseProjectTabs(serializeProjectTabs(state))).toEqual(state)
  })

  it("drops the tab of a stopped session", () => {
    const state = activateProjectTab(EMPTY_PROJECT_TABS, "proj-a", session("s1", "First"))

    const pruned = pruneProjectTabs(state, {
      sessions: [
        {
          projectKey: "proj-a",
          environmentId: LOCAL,
          sessionId: "s1",
          title: "First",
          isTop: true,
          running: false,
          parentId: null,
        },
      ],
      pendingEnvironments: new Set(),
      downEnvironments: new Set(),
    })

    expect(projectTabList(pruned, "proj-a").entries).toEqual([])
  })

  it("drops a stopped sub-agent's tab, which has nothing to show", () => {
    const state = activateProjectTab(EMPTY_PROJECT_TABS, "proj-a", { ...session("s2", "Child"), topLevel: false })

    const pruned = pruneProjectTabs(state, {
      sessions: [
        {
          projectKey: "proj-a",
          environmentId: LOCAL,
          sessionId: "s2",
          title: "Child",
          isTop: false,
          running: false,
          parentId: "s1",
        },
      ],
      pendingEnvironments: new Set(),
      downEnvironments: new Set(),
    })

    expect(projectTabList(pruned, "proj-a").entries).toEqual([])
  })

  it("lets a tab close while its machine is down, and does not bring back the cached session", () => {
    const tabs = activateProjectTab(EMPTY_PROJECT_TABS, "repo", session("s1", "Remote", MINI))

    const cached: LiveProjectSession = {
      ...session("s1", "Remote", MINI),
      projectKey: "repo",
      isTop: true,
      parentId: null,
    }

    const sync = (state: typeof tabs) =>
      pruneProjectTabs(state, { sessions: [cached], pendingEnvironments: new Set(), downEnvironments: new Set([MINI]) })

    const synced = sync(tabs)

    expect(projectTabList(synced, "repo").entries).toEqual([{ ...session("s1", "Remote", MINI), running: false }])

    const closed = closeProjectTab(synced, "repo", sessionTabKey({ environmentId: MINI, sessionId: "s1" })).next

    expect(projectTabList(closed, "repo").entries).toEqual([])
    expect(projectTabList(sync(closed), "repo").entries).toEqual([])
  })

  it("keeps an unavailable peer's tab until the inventory removes that owner", () => {
    const tabs = activateProjectTab(EMPTY_PROJECT_TABS, "repo", session("s1", "Remote", MINI))

    const pending = withInventory(emptyState(""), {
      environmentId: LOCAL,
      data: [environmentOf(MINI, "mini", "unreachable")],
    })

    const entries = (state: typeof pending) =>
      projectTabList(
        pruneProjectTabs(tabs, {
          sessions: [{ ...session("s1"), projectKey: "repo", isTop: true, parentId: null }],
          pendingEnvironments: pendingEnvironments(state, [{ environmentId: LOCAL, harnesses: [] }]),
          downEnvironments: new Set(),
        }),
        "repo",
      ).entries.map((entry) => entry.environmentId)

    expect(entries(emptyState("Connecting…"))).toEqual([MINI, LOCAL])
    expect(entries(pending)).toEqual([MINI, LOCAL])

    const removed = applyEvent(
      pending,
      {
        type: "environment.removed",
        environmentId: LOCAL,
        eventId: "evt_1",
        createdAt: 1,
        durable: { aggregateId: MINI, seq: 1, version: 1 },
        data: { environmentId: MINI },
      },
      1,
    )

    expect(entries(removed)).toEqual([LOCAL])
  })

  it("prunes only the missing owner of a shared session id and activates the remaining tab", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-agyx", session("ses_live", "main", MINI))
    state = activateProjectTab(state, "proj-agyx", session("ses_live", "Vibest/agyx", LOCAL))

    expect(projectTabList(state, "proj-agyx").entries).toHaveLength(2)

    const pruned = pruneProjectTabs(state, {
      sessions: [
        {
          projectKey: "proj-agyx",
          environmentId: MINI,
          sessionId: "ses_live",
          title: "main",
          isTop: true,
          running: true,
          parentId: null,
        },
      ],
      pendingEnvironments: new Set(),
      downEnvironments: new Set(),
    })

    expect(projectTabList(pruned, "proj-agyx").entries).toEqual([session("ses_live", "main", MINI)])
    expect(projectTabList(pruned, "proj-agyx").activeKey).toBe(
      sessionTabKey({ environmentId: MINI, sessionId: "ses_live" }),
    )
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
          environmentId: LOCAL,
          sessionId: "parent",
          title: "Parent",
          isTop: true,
          running: true,
          parentId: null,
        },
        {
          projectKey: "proj-a",
          environmentId: LOCAL,
          sessionId: "other",
          title: "Other",
          isTop: true,
          running: true,
          parentId: null,
        },
        {
          projectKey: "proj-a",
          environmentId: LOCAL,
          sessionId: "child",
          title: "Child",
          isTop: false,
          running: true,
          parentId: "parent",
        },
      ],
      pendingEnvironments: new Set(),
      downEnvironments: new Set(),
    })

    const list = projectTabList(pruned, "proj-a")

    expect(list.entries.map((entry) => entry.sessionId)).toEqual(["parent", "other"])
    expect(list.activeKey).toBe(sessionTabKey({ environmentId: LOCAL, sessionId: "parent" }))
    expect(projectTabAtIndex(pruned, "proj-a", 3)).toBeNull()
  })

  it("remembers the last active tab for a specific computer when a project spans multiple hosts", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", session("m1", "Mini main", MINI))
    state = activateProjectTab(state, "proj-a", session("m2", "Mini recent", MINI))
    state = activateProjectTab(state, "proj-a", session("l1", "Local active", LOCAL))

    expect(lastActiveProjectTab(state, "proj-a")?.sessionId).toBe("l1")
    expect(lastActiveProjectTab(state, "proj-a", LOCAL)?.sessionId).toBe("l1")
    expect(lastActiveProjectTab(state, "proj-a", MINI)?.sessionId).toBe("m2")
    expect(lastActiveProjectTab(state, "proj-a", "env_other")).toBeNull()
  })

  it("renames a session tab, preserves the custom name across refresh and serialization, and clears it when blank", () => {
    const key = sessionTabKey({ environmentId: LOCAL, sessionId: "s1" })
    let state = activateProjectTab(EMPTY_PROJECT_TABS, "proj-a", session("s1", "Server title"))

    state = renameProjectTab(state, "proj-a", key, "  Release prep  ")
    expect(projectTabList(state, "proj-a").entries[0]).toMatchObject({ title: "Server title", name: "Release prep" })
    expect(sessionTabLabel(projectTabList(state, "proj-a").entries[0]!, "Updated title")).toBe("Release prep")

    const reactivated = activateProjectTab(state, "proj-a", session("s1", "Updated title"))

    expect(projectTabList(reactivated, "proj-a").entries[0]).toMatchObject({
      title: "Updated title",
      name: "Release prep",
    })

    const pruned = pruneProjectTabs(reactivated, {
      sessions: [
        {
          projectKey: "proj-a",
          environmentId: LOCAL,
          sessionId: "s1",
          title: "Server title 2",
          isTop: true,
          running: true,
          parentId: null,
        },
      ],
      pendingEnvironments: new Set(),
      downEnvironments: new Set(),
    })

    expect(projectTabList(pruned, "proj-a").entries[0]).toMatchObject({
      title: "Server title 2",
      name: "Release prep",
    })

    const restored = parseProjectTabs(serializeProjectTabs(pruned))

    expect(projectTabList(restored, "proj-a").entries[0]).toMatchObject({
      title: "Server title 2",
      name: "Release prep",
    })

    const cleared = renameProjectTab(restored, "proj-a", key, "   ")

    expect(projectTabList(cleared, "proj-a").entries[0]?.name).toBeUndefined()
    expect(sessionTabLabel(projectTabList(cleared, "proj-a").entries[0]!, "Server title 2")).toBe("Server title 2")
  })
})
