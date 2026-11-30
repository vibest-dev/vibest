import type { PaneInfo, SpaceInfo, TabInfo } from "herdr"
import { describe, expect, it } from "vitest"

import { activateProjectTab, EMPTY_PROJECT_TABS, sessionTabKey } from "../../shared/project-tabs.ts"
import type { VibestSession } from "../../shared/vibest-model.ts"
import { topbarState } from "./topbar-state.ts"

const makeTab = (overrides: Partial<TabInfo> = {}): TabInfo => ({
  id: "tb1",
  index: 1,
  name: "fix login",
  named: true,
  active: true,
  status: "working",
  panes: 1,
  zoomed: false,
  settled: false,
  settled_at: null,
  changed_at: null,
  working_since: null,
  ...overrides,
})

const makeSpace = (overrides: Partial<SpaceInfo> = {}): SpaceInfo => ({
  id: "sp1",
  index: 1,
  name: "api",
  named: false,
  folder: "",
  machine: null,
  branch: "main",
  active: true,
  status: null,
  tabs: [makeTab()],
  ...overrides,
})

const makeSession = (overrides: Partial<VibestSession> = {}): VibestSession => ({
  id: "ses_1",
  projectId: "prj_1",
  machine: "local",
  parentId: null,
  name: "Main thread",
  agent: "coordinator",
  harness: "pi",
  status: "working",
  branch: "main",
  terminal: "t1",
  lastActive: 1000,
  finished: null,
  to: [],
  ...overrides,
})

const layout = (panel: { hidden: boolean; active: string }, sidebarHidden = false) => ({
  id: "root",
  children: [
    { id: "sidebar", hidden: sidebarHidden },
    { id: "workspace", children: [{ id: "right-panel", ...panel }] },
  ],
})

const none: PaneInfo[] = []

describe("topbarState", () => {
  it("marks top-level session tabs non-closable and opened subagent tabs closable", () => {
    const localMain = makeSession()

    const remoteMain = makeSession({
      id: "ses_r1",
      machine: "mac-mini",
      name: "main",
      status: "blocked",
      terminal: "mac-mini/t21s",
    })

    const sub = makeSession({
      id: "ses_sub",
      parentId: "ses_1",
      name: "Worker",
      status: "done",
      terminal: "t2",
    })

    let tabs = EMPTY_PROJECT_TABS

    tabs = activateProjectTab(tabs, "proj-vibest", {
      machine: "local",
      sessionId: "ses_1",
      title: "Fallback",
      subagent: false,
    })
    tabs = activateProjectTab(tabs, "proj-vibest", {
      machine: "mac-mini",
      sessionId: "ses_r1",
      title: "main",
      subagent: false,
    })
    tabs = activateProjectTab(tabs, "proj-vibest", {
      machine: "local",
      sessionId: "ses_sub",
      title: "Worker",
      subagent: true,
    })
    tabs = activateProjectTab(tabs, "proj-other", {
      machine: "local",
      sessionId: "ses_other",
      title: "Other",
      subagent: false,
    })

    const state = topbarState({
      layout: layout({ hidden: false, active: "agents" }),
      projectTabs: tabs,
      activeProjectKey: "proj-vibest",
      hasActiveGroup: true,
      inVibest: true,
      spaces: [makeSpace()],
      panes: none,
      sessions: [localMain, remoteMain, sub],
      start: null,
    })

    expect(state.mode).toBe("project")
    expect(state.activeProjectKey).toBe("proj-vibest")
    expect(state.canAdd).toBe(true)
    expect(state.shownPanel).toBe("agents")
    expect(state.sidebarHidden).toBe(false)
    expect(state.tabs).toEqual([
      {
        kind: "session",
        key: sessionTabKey("local", "ses_1"),
        projectKey: "proj-vibest",
        machine: "local",
        sessionId: "ses_1",
        title: "Main thread",
        status: "working",
        active: false,
        closable: false,
        entry: { machine: "local", sessionId: "ses_1", title: "Fallback", subagent: false },
      },
      {
        kind: "session",
        key: sessionTabKey("mac-mini", "ses_r1"),
        projectKey: "proj-vibest",
        machine: "mac-mini",
        sessionId: "ses_r1",
        title: "main",
        status: "blocked",
        active: false,
        closable: false,
        entry: { machine: "mac-mini", sessionId: "ses_r1", title: "main", subagent: false },
      },
      {
        kind: "session",
        key: sessionTabKey("local", "ses_sub"),
        projectKey: "proj-vibest",
        machine: "local",
        sessionId: "ses_sub",
        title: "Worker",
        status: "done",
        active: true,
        closable: true,
        entry: { machine: "local", sessionId: "ses_sub", title: "Worker", subagent: true },
      },
    ])
  })

  it("shows a temporary active New session tab when startRequest is active", () => {
    const tabs = activateProjectTab(EMPTY_PROJECT_TABS, "proj-vibest", {
      machine: "local",
      sessionId: "ses_1",
      title: "Main thread",
      subagent: false,
    })

    const state = topbarState({
      layout: layout({ hidden: true, active: "files" }, true),
      projectTabs: tabs,
      activeProjectKey: "proj-vibest",
      hasActiveGroup: true,
      inVibest: true,
      spaces: [],
      panes: none,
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
    })
  })

  it("shows the active regular Space tabs when outside Vibest", () => {
    const space = makeSpace({
      id: "sp2",
      tabs: [
        makeTab({ id: "tb1", index: 1, name: "server", named: true, active: false, status: "done" }),
        makeTab({ id: "tb2", index: 2, name: "2", named: false, active: true, status: null }),
      ],
    })

    const state = topbarState({
      layout: layout({ hidden: true, active: "agents" }),
      projectTabs: EMPTY_PROJECT_TABS,
      activeProjectKey: null,
      hasActiveGroup: false,
      inVibest: false,
      spaces: [space],
      panes: none,
      sessions: [],
      start: null,
    })

    expect(state.mode).toBe("space")
    expect(state.activeSpaceId).toBe("sp2")
    expect(state.canAdd).toBe(true)
    expect(state.tabs).toEqual([
      {
        kind: "space-tab",
        key: "space-tab:tb1",
        tabId: "tb1",
        spaceId: "sp2",
        title: "server",
        status: "done",
        active: false,
      },
      {
        kind: "space-tab",
        key: "space-tab:tb2",
        tabId: "tb2",
        spaceId: "sp2",
        title: "Terminal 2",
        status: null,
        active: true,
      },
    ])
  })
})
