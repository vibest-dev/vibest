import { environmentOf, LOCAL, MINI, mockState, type SessionFields, sessionOf } from "@vibest/state/fakes/vibest-mock"
import { projectGroups } from "@vibest/state/project-groups"
import { downEnvironments, type VibestSession } from "@vibest/state/vibest-model"
import { describe, expect, it } from "vitest"

import {
  activateProjectTab,
  EMPTY_PROJECT_TABS,
  projectTabAtIndex,
  pruneProjectTabs,
  sessionTabKey,
} from "../../shared/project-tabs.ts"
import { activeTopbarTab, projectAfterLastTab, topbarState } from "./topbar-state.ts"

const makeSession = (overrides: SessionFields = {}): VibestSession =>
  sessionOf({
    sessionId: "ses_1",
    projectId: "prj_1",
    environmentId: LOCAL,
    parentSessionId: null,
    title: "Main thread",
    agent: "coordinator",
    harness: "pi",
    status: "working",
    branch: "main",
    address: "t1",
    activeAt: 1000,
    to: [],
    ...overrides,
  })

const layout = (panel: { hidden: boolean; active: string }, sidebarHidden = false) => ({
  id: "root",
  children: [
    { id: "sidebar", hidden: sidebarHidden },
    {
      id: "workspace",
      children: [{ id: "right-panel", hidden: panel.hidden, children: [{ id: "right-stack", active: panel.active }] }],
    },
  ],
})

describe("topbarState", () => {
  it("keeps the open project on its start page when its last session or native tab exits", () => {
    const live = makeSession()
    const group = { ...projectGroups(mockState(0))[0]!, tops: [live] }
    const shown = { projectKey: group.key, spaceId: "vibest-prj_1", session: live.session }
    const empty: typeof group = { ...group, tops: [] }
    const space = { active: true, id: shown.spaceId }

    expect(projectAfterLastTab(shown, [empty], [space])).toBe(empty)
    expect(projectAfterLastTab(shown, [group], [])).toBe(group)
    expect(projectAfterLastTab(shown, [group, { ...empty, key: "background" }], [space])).toBeNull()
    expect(projectAfterLastTab(shown, [empty], [{ ...space, active: false }])).toBeNull()
    expect(projectAfterLastTab(shown, [{ ...group, tops: [makeSession({ sessionId: "other" })] }], [])).toBeNull()
  })

  it("resolves top-level sessions with their live names, and leaves owned sessions out", () => {
    const localMain = makeSession()

    const sub = makeSession({
      sessionId: "ses_sub",
      parentSessionId: "ses_1",
      title: "Worker",
      status: "idle",
      address: "t2",
    })

    let tabs = EMPTY_PROJECT_TABS

    tabs = activateProjectTab(tabs, "proj-vibest", {
      kind: "session",
      environmentId: LOCAL,
      sessionId: "ses_1",
      title: "Fallback",
      topLevel: true,
      running: true,
    })
    tabs = activateProjectTab(tabs, "proj-vibest", {
      kind: "session",
      environmentId: LOCAL,
      sessionId: "ses_sub",
      title: "Worker",
      topLevel: false,
      running: true,
    })

    const state = topbarState({
      state: mockState(1),
      layout: layout({ hidden: false, active: "agents" }),
      projectTabs: tabs,
      activeProjectKey: "proj-vibest",
      hasActiveGroup: true,
      sessions: [localMain, sub],
      start: null,
    })

    expect(state.tabs).toEqual([
      {
        kind: "session",
        key: sessionTabKey({ environmentId: LOCAL, sessionId: "ses_1" }),
        projectKey: "proj-vibest",
        environmentId: LOCAL,
        label: null,
        sessionId: "ses_1",
        title: "Main thread",
        harness: { icon: "icons/pi.svg", label: "Pi", tint: true },
        controlName: "Pi · Main thread",
        status: "working",
        active: false,
        closable: false,
        down: null,
        entry: {
          kind: "session",
          environmentId: LOCAL,
          sessionId: "ses_1",
          title: "Fallback",
          topLevel: true,
          running: true,
        },
      },
    ])
  })

  it("marks a tab whose machine is down with the reason, and lets it close", () => {
    const state = { ...mockState(1), environments: [environmentOf(MINI, "mini", "unreachable", "mini did not answer")] }
    const cached = makeSession({ environmentId: MINI, sessionId: "ses_away", title: "Relay" })

    const opened = activateProjectTab(EMPTY_PROJECT_TABS, "proj-vibest", {
      kind: "session",
      environmentId: MINI,
      sessionId: "ses_away",
      title: "Relay",
      topLevel: true,
      running: true,
    })

    const tabs = pruneProjectTabs(opened, {
      sessions: [
        {
          projectKey: "proj-vibest",
          environmentId: MINI,
          sessionId: "ses_away",
          title: "Relay",
          isTop: true,
          running: true,
          parentId: null,
        },
      ],
      pendingEnvironments: new Set(),
      downEnvironments: downEnvironments(state),
    })

    const drawn = topbarState({
      state,
      layout: layout({ hidden: false, active: "agents" }),
      projectTabs: tabs,
      activeProjectKey: "proj-vibest",
      hasActiveGroup: true,
      sessions: [cached],
      start: null,
    })

    expect(drawn.tabs.map((tab) => tab.kind === "session" && [tab.title, tab.down, tab.closable])).toEqual([
      ["Relay", "mini did not answer", true],
    ])
  })

  it("uses separate action targets for two sessions with the same default title", () => {
    const sessions = ["pi", "grok", "pi"].map((harness, index) =>
      makeSession({ sessionId: `ses_${index}`, harness, title: "Vibest/shop" }),
    )

    const projectTabs = sessions.reduce(
      (tabs, { session }) =>
        activateProjectTab(tabs, "shop", {
          kind: "session",
          environmentId: LOCAL,
          sessionId: session.sessionId,
          title: session.title,
          topLevel: true,
          running: true,
        }),
      EMPTY_PROJECT_TABS,
    )

    const state = topbarState({
      state: mockState(1),
      layout: null,
      projectTabs,
      activeProjectKey: "shop",
      hasActiveGroup: true,
      sessions,
      start: null,
    })

    expect(state.tabs.map((tab) => tab.controlName)).toEqual([
      "Pi · Vibest/shop (1)",
      "Grok · Vibest/shop",
      "Pi · Vibest/shop (2)",
    ])
    expect(state.tabs.map((tab) => tab.kind === "session" && tab.harness?.icon)).toEqual([
      "icons/pi.svg",
      "icons/grok.svg",
      "icons/pi.svg",
    ])
  })

  it("shows a temporary active New session tab when startRequest is active", () => {
    const tabs = activateProjectTab(EMPTY_PROJECT_TABS, "proj-vibest", {
      kind: "session",
      environmentId: LOCAL,
      sessionId: "ses_1",
      title: "Main thread",
      topLevel: true,
      running: true,
    })

    const state = topbarState({
      state: mockState(1),
      layout: layout({ hidden: true, active: "files" }, true),
      projectTabs: tabs,
      activeProjectKey: "proj-vibest",
      hasActiveGroup: true,
      sessions: [makeSession()],
      start: { key: "proj-vibest" },
    })

    expect(state.shownPanel).toBeNull()
    expect(state.sidebarHidden).toBe(true)
    expect(state.tabs).toHaveLength(2)
    expect(state.tabs[0]).toMatchObject({ kind: "session", active: false, closable: false })
    expect(state.tabs[1]).toEqual({
      kind: "start",
      key: "start",
      projectKey: "proj-vibest",
      title: "New session",
      controlName: "New session",
    })
  })

  it("keeps the empty project selected without a New session tab after closing it", () => {
    const state = topbarState({
      state: mockState(1),
      layout: { id: "main", active: "project-home" },
      projectTabs: EMPTY_PROJECT_TABS,
      activeProjectKey: "docs",
      hasActiveGroup: true,
      sessions: [],
      start: null,
    })

    expect(state).toMatchObject({ activeProjectKey: "docs", tabs: [], canAdd: true })
  })

  it("has no tabs and no add button when no project is active", () => {
    const state = topbarState({
      state: mockState(1),
      layout: layout({ hidden: true, active: "agents" }),
      projectTabs: EMPTY_PROJECT_TABS,
      activeProjectKey: null,
      hasActiveGroup: false,
      sessions: [],
      start: null,
    })

    expect(state.activeProjectKey).toBeNull()
    expect(state.canAdd).toBe(false)
    expect(state.tabs).toEqual([])
  })

  it("finds the active tab index for the start tab and the empty state", () => {
    const startState = topbarState({
      state: mockState(1),
      layout: layout({ hidden: true, active: "files" }, true),
      projectTabs: activateProjectTab(EMPTY_PROJECT_TABS, "proj-vibest", {
        kind: "session",
        environmentId: LOCAL,
        sessionId: "ses_1",
        title: "Main thread",
        topLevel: true,
        running: true,
      }),
      activeProjectKey: "proj-vibest",
      hasActiveGroup: true,
      sessions: [makeSession()],
      start: { key: "proj-vibest" },
    })

    expect(activeTopbarTab(startState.tabs)).toEqual({ index: 1, key: "start" })

    expect(activeTopbarTab([])).toEqual({ index: -1, key: null })
  })

  it("selects the parent tab when a promoted child is back under that parent", () => {
    let tabs = activateProjectTab(EMPTY_PROJECT_TABS, "proj-a", {
      kind: "session",
      environmentId: LOCAL,
      sessionId: "parent",
      title: "Parent",
      topLevel: true,
      running: true,
    })

    tabs = activateProjectTab(tabs, "proj-a", {
      kind: "session",
      environmentId: LOCAL,
      sessionId: "child",
      title: "Child",
      topLevel: true,
      running: true,
    })

    const pruned = pruneProjectTabs(tabs, {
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

    const drawn = topbarState({
      state: mockState(1),
      layout: layout({ hidden: true, active: "agents" }),
      projectTabs: pruned,
      activeProjectKey: "proj-a",
      hasActiveGroup: true,
      sessions: [
        makeSession({ sessionId: "parent", title: "Parent" }),
        makeSession({ sessionId: "child", title: "Child", parentSessionId: "parent" }),
      ],
      start: null,
    })

    expect(drawn.tabs.map((tab) => (tab.kind === "session" ? [tab.sessionId, tab.active] : []))).toEqual([
      ["parent", true],
    ])
    expect(projectTabAtIndex(pruned, "proj-a", 2)).toBeNull()
  })
})
