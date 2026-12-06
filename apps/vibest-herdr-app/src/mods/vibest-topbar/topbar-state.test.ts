import type { PaneInfo, SpaceInfo, TabInfo } from "herdr"
import { describe, expect, it } from "vitest"

import { activateProjectTab, EMPTY_PROJECT_TABS, sessionTabKey, terminalTabKey } from "../../shared/project-tabs.ts"
import type { VibestSession } from "../../shared/vibest-model.ts"
import { activeTopbarTab, topbarState } from "./topbar-state.ts"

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

const makePane = (overrides: Partial<PaneInfo> = {}): PaneInfo => ({
  pane: "p1",
  terminal: "t10",
  tab: "vibest-term-1",
  title: "dinq@mac: ~",
  name: null,
  cwd: "/work/vibest",
  branch: "main",
  status: null,
  app: null,
  program: {
    key: "shell",
    name: "zsh",
    icon: "icons/shell.svg",
    tint: true,
    tile: null,
    color: null,
    shell: true,
    agent: false,
  },
  focused: true,
  zoomed: false,
  movable: false,
  scroll: null,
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
    {
      id: "workspace",
      children: [{ id: "right-panel", hidden: panel.hidden, children: [{ id: "right-stack", active: panel.active }] }],
    },
  ],
})

const none: PaneInfo[] = []

describe("topbarState", () => {
  it("resolves top-level sessions and project terminal tabs with live pane titles, and leaves owned sessions out", () => {
    const localMain = makeSession()

    const sub = makeSession({
      id: "ses_sub",
      parentId: "ses_1",
      name: "Worker",
      status: "done",
      terminal: "t2",
    })

    let tabs = EMPTY_PROJECT_TABS

    tabs = activateProjectTab(tabs, "proj-vibest", {
      kind: "session",
      machine: "local",
      sessionId: "ses_1",
      title: "Fallback",
      topLevel: true,
    })
    tabs = activateProjectTab(tabs, "proj-vibest", {
      kind: "terminal",
      machine: "local",
      terminal: "t10",
      tabId: "vibest-term-1",
      title: "Terminal",
    })
    tabs = activateProjectTab(tabs, "proj-vibest", {
      kind: "session",
      machine: "local",
      sessionId: "ses_sub",
      title: "Worker",
      topLevel: false,
    })

    const state = topbarState({
      layout: layout({ hidden: false, active: "agents" }),
      projectTabs: tabs,
      activeProjectKey: "proj-vibest",
      hasActiveGroup: true,
      inVibest: true,
      spaces: [makeSpace()],
      panes: [makePane()],
      sessions: [localMain, sub],
      start: null,
    })

    expect(state.mode).toBe("project")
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
        entry: { kind: "session", machine: "local", sessionId: "ses_1", title: "Fallback", topLevel: true },
      },
      {
        kind: "terminal",
        key: terminalTabKey("t10"),
        projectKey: "proj-vibest",
        machine: "local",
        terminal: "t10",
        tabId: "vibest-term-1",
        title: "zsh",
        status: null,
        active: false,
        entry: { kind: "terminal", machine: "local", terminal: "t10", tabId: "vibest-term-1", title: "Terminal" },
      },
    ])
  })

  it("shows a temporary active New session tab when startRequest is active", () => {
    const tabs = activateProjectTab(EMPTY_PROJECT_TABS, "proj-vibest", {
      kind: "session",
      machine: "local",
      sessionId: "ses_1",
      title: "Main thread",
      topLevel: true,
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

  it("finds the active tab index across session, terminal, space-tab, start, and empty states", () => {
    const startState = topbarState({
      layout: layout({ hidden: true, active: "files" }, true),
      projectTabs: activateProjectTab(EMPTY_PROJECT_TABS, "proj-vibest", {
        kind: "session",
        machine: "local",
        sessionId: "ses_1",
        title: "Main thread",
        topLevel: true,
      }),
      activeProjectKey: "proj-vibest",
      hasActiveGroup: true,
      inVibest: true,
      spaces: [],
      panes: none,
      sessions: [makeSession()],
      start: { key: "proj-vibest" },
    })

    expect(activeTopbarTab(startState.tabs)).toEqual({ index: 1, key: "start" })

    const spaceState = topbarState({
      layout: layout({ hidden: true, active: "agents" }),
      projectTabs: EMPTY_PROJECT_TABS,
      activeProjectKey: null,
      hasActiveGroup: false,
      inVibest: false,
      spaces: [
        makeSpace({
          id: "sp2",
          tabs: [
            makeTab({ id: "tb1", index: 1, name: "server", active: false }),
            makeTab({ id: "tb2", index: 2, name: "web", active: true }),
          ],
        }),
      ],
      panes: none,
      sessions: [],
      start: null,
    })

    expect(activeTopbarTab(spaceState.tabs)).toEqual({ index: 1, key: "space-tab:tb2" })
    expect(activeTopbarTab([])).toEqual({ index: -1, key: null })
  })
})
