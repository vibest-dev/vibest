import type { PaneInfo, SpaceInfo, TabInfo } from "herdr"
import { describe, expect, it } from "vitest"

import type { ProjectGroup } from "../../shared/project-groups.ts"
import { chosenMark } from "../../shared/project-mark.ts"
import type { VibestSession } from "../../shared/vibest-model.ts"
import { activateEntry, EMPTY_WORKING_SET, sessionEntryKey, tabEntryKey } from "../../shared/working-set.ts"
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
  name: "Working-set tabs",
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

const makeGroup = (sessions: readonly VibestSession[]): ProjectGroup => ({
  key: "github.com/vibest-dev/vibest",
  label: "vibest",
  members: [
    {
      machine: "local",
      project: {
        id: "prj_1",
        machine: "local",
        directory: "/work/vibest",
        activity: "working",
        repositories: [{ path: "/work/vibest", identity: "github.com/vibest-dev/vibest" }],
      },
    },
  ],
  tops: sessions.filter((s) => s.parentId === null),
  sessions,
  activity: "working",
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
  it("resolves live session tabs, subagent tabs, and regular space tabs with marks and favicons", () => {
    const main = makeSession()
    const sub = makeSession({ id: "ses_sub", parentId: "ses_1", name: "Subagent", status: "blocked", terminal: "t2" })
    const group = makeGroup([main, sub])
    let ws = EMPTY_WORKING_SET

    ws = activateEntry(ws, {
      kind: "session",
      machine: "local",
      sessionId: "ses_1",
      title: "Fallback",
      projectKey: "",
      projectLabel: "",
    })
    ws = activateEntry(ws, {
      kind: "session",
      machine: "local",
      sessionId: "ses_sub",
      title: "Fallback sub",
      projectKey: group.key,
      projectLabel: group.label,
    })
    ws = activateEntry(ws, {
      kind: "tab",
      tabId: "tb1",
      spaceId: "sp1",
      title: "Old tab",
    })

    const state = topbarState({
      layout: layout({ hidden: false, active: "agents" }),
      workingSet: ws,
      spaces: [makeSpace()],
      panes: none,
      groups: [group],
      sessions: [main, sub],
      marks: {},
      favicons: { [group.key]: "cache/vibest-icons/vibest.svg" },
      start: null,
    })

    expect(state.shownPanel).toBe("agents")
    expect(state.sidebarHidden).toBe(false)
    expect(state.tabs).toHaveLength(3)
    expect(state.tabs[0]).toMatchObject({
      kind: "session",
      key: sessionEntryKey("local", "ses_1"),
      title: "Working-set tabs",
      projectKey: group.key,
      projectLabel: "vibest",
      status: "working",
      active: false,
      favicon: "cache/vibest-icons/vibest.svg",
    })
    expect(state.tabs[1]).toMatchObject({
      kind: "session",
      key: sessionEntryKey("local", "ses_sub"),
      title: "Subagent",
      projectKey: group.key,
      status: "blocked",
      active: false,
      favicon: "cache/vibest-icons/vibest.svg",
    })
    expect(state.tabs[2]).toMatchObject({
      kind: "tab",
      key: tabEntryKey("tb1"),
      title: "fix login",
      status: "working",
      active: true,
    })
  })

  it("prefers user-chosen project mark over favicon and shows temporary active start tab", () => {
    const main = makeSession()
    const group = makeGroup([main])
    const choice = { text: "VB", color: "#5b8def" as const }

    const ws = activateEntry(EMPTY_WORKING_SET, {
      kind: "session",
      machine: "local",
      sessionId: "ses_1",
      title: "Working-set tabs",
      projectKey: group.key,
      projectLabel: group.label,
    })

    const state = topbarState({
      layout: layout({ hidden: true, active: "files" }, true),
      workingSet: ws,
      spaces: [],
      panes: none,
      groups: [group],
      sessions: [main],
      marks: { [group.key]: choice },
      favicons: { [group.key]: "cache/vibest-icons/vibest.svg" },
      start: { key: group.key, label: group.label },
    })

    expect(state.shownPanel).toBeNull()
    expect(state.sidebarHidden).toBe(true)
    expect(state.tabs).toHaveLength(2)
    expect(state.tabs[0]).toMatchObject({
      kind: "session",
      active: false,
      favicon: null,
      mark: chosenMark("vibest", choice),
    })
    expect(state.tabs[1]).toEqual({
      kind: "start",
      key: "start",
      title: "New session",
      projectKey: group.key,
      projectLabel: "vibest",
      mark: chosenMark("vibest", choice),
      favicon: null,
    })
  })

  it("renders persisted fallback metadata smoothly while feeds warm up", () => {
    const ws = activateEntry(EMPTY_WORKING_SET, {
      kind: "session",
      machine: "box",
      sessionId: "ses_remote",
      title: "Remote build",
      projectKey: "repo:api",
      projectLabel: "api",
    })

    const state = topbarState({
      layout: layout({ hidden: false, active: "files" }),
      workingSet: ws,
      spaces: [],
      panes: none,
      groups: [],
      sessions: [],
      marks: {},
      favicons: {},
      start: null,
    })

    expect(state.tabs).toEqual([
      {
        kind: "session",
        key: sessionEntryKey("box", "ses_remote"),
        machine: "box",
        sessionId: "ses_remote",
        title: "Remote build",
        projectKey: "repo:api",
        projectLabel: "api",
        status: "idle",
        active: true,
        mark: chosenMark("api", undefined),
        favicon: null,
        entry: {
          kind: "session",
          machine: "box",
          sessionId: "ses_remote",
          title: "Remote build",
          projectKey: "repo:api",
          projectLabel: "api",
        },
      },
    ])
  })
})
