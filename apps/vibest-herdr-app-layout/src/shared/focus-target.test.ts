import { type SessionFields, sessionOf } from "@vibest/state/fakes/vibest-mock"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { EMPTY_PROJECT_TABS, type ProjectTabsState, sessionTabKey } from "@vibest/state/project-tabs"
import type { VibestSession } from "@vibest/state/vibest-model"
import type { PaneInfo, SpaceInfo } from "herdr"
import { describe, expect, it } from "vitest"

import {
  type FocusInfo,
  lastSelection,
  resolveActiveFocus,
  resolveFocusedVibestSession,
  resolveSessionInFront,
  tabInFront,
} from "./focus-target.ts"

const makeSession = (overrides: SessionFields = {}): VibestSession =>
  sessionOf({
    sessionId: "ses_1",
    projectId: "prj_1",

    parentSessionId: null,
    title: "Vibest/abaopro",
    agent: "coordinator",
    harness: "claude",
    status: "working",
    branch: "main",
    address: "t18p",
    activeAt: 1000,
    to: [],
    ...overrides,
  })

const makeGroup = (session: VibestSession): ProjectGroup => ({
  key: "proj-abaopro",
  label: "abaopro",
  name: "abaopro",
  machine: null,
  members: [],
  sessions: [session],
  tops: [session],
})

const makeSpace = (id: string, active: boolean): SpaceInfo => ({
  id,
  index: 1,
  name: id,
  named: false,
  folder: "",
  machine: null,
  branch: null,
  active,
  status: null,
  tabs: [],
})

const makeFocus = (overrides: Partial<FocusInfo> = {}): FocusInfo => ({
  space: "sp-new",
  tab: "tb-new",
  pane: "p-new",
  terminal: "t-shell",
  shown: null,
  agent: null,
  cwd: "/Users/dinq",
  selection: null,
  ...overrides,
})

describe("resolveActiveFocus and resolveFocusedVibestSession", () => {
  it("ignores focused().agent when a newly created space is focused", () => {
    const session = makeSession()
    const group = makeGroup(session)
    const panes: PaneInfo[] = []
    const allSpaces = [makeSpace("vibest-projects", false), makeSpace("sp-new", true)]
    const rawFocus = makeFocus({ agent: "t18p" })
    const live = resolveActiveFocus(rawFocus, allSpaces)

    expect(live?.space).toBe("sp-new")
    expect(resolveFocusedVibestSession([group], [session], panes, live)).toBeNull()
  })

  it("ignores stale focus from the previous space when a new space is active", () => {
    const session = makeSession()
    const group = makeGroup(session)
    const panes: PaneInfo[] = []
    const allSpaces = [makeSpace("vibest-projects", false), makeSpace("sp-new", true)]

    const rawFocus = makeFocus({
      space: "vibest-projects",
      tab: "vibest-ses_1",
      pane: "p-old",
      terminal: "t18p",
      cwd: "/Users/dinq/Work/ix/abaopro",
    })

    const live = resolveActiveFocus(rawFocus, allSpaces)

    expect(live).toBeNull()
    expect(resolveFocusedVibestSession([group], [session], panes, live)).toBeNull()
  })

  it("matches the focused project session when the project space is active", () => {
    const session = makeSession()
    const group = makeGroup(session)
    const panes: PaneInfo[] = []
    const allSpaces = [makeSpace("vibest-projects", true), makeSpace("sp-other", false)]

    const rawFocus = makeFocus({
      space: "vibest-projects",
      tab: "vibest-ses_1",
      pane: "p-old",
      terminal: "t18p",
      cwd: "/Users/dinq/Work/ix/abaopro",
    })

    const live = resolveActiveFocus(rawFocus, allSpaces)
    const target = resolveFocusedVibestSession([group], [session], panes, live)

    expect(target?.group.key).toBe("proj-abaopro")
  })

  it("follows the focused tab, not a terminal peeked over it", () => {
    const a = makeSession()
    const b = makeSession({ sessionId: "ses_2", address: "t-peeked" })
    const group = { ...makeGroup(a), sessions: [a, b], tops: [a, b] }
    const panes = [{ tab: "tb-a", terminal: "t18p" }]
    const peek = makeFocus({ tab: "tb-a", pane: null, terminal: "t-peeked" })

    expect(resolveFocusedVibestSession([group], [a, b], panes, peek)?.session).toBe(a)
  })

  it("has a helper in front while it is peeked over its starter, and the starter again after that", () => {
    const starter = makeSession()
    const helper = makeSession({ sessionId: "ses_2", parentSessionId: "ses_1", address: "t-helper" })
    const group = { ...makeGroup(starter), sessions: [starter, helper] }
    const panes = [{ tab: "tb-a", terminal: "t18p" }]
    const inFront = (focus: FocusInfo) => resolveSessionInFront([group], [starter, helper], panes, focus)?.session

    expect(inFront(makeFocus({ tab: "tb-a", pane: null, terminal: "t-helper" }))).toBe(helper)
    expect(inFront(makeFocus({ tab: "tb-a", pane: "p-a", terminal: "t18p" }))).toBe(starter)
  })
})

describe("tabInFront", () => {
  it("is not the tab while a helper is peeked over it or a panel fills the window", () => {
    const terminal = makeFocus({ tab: "tb-a", pane: "p-a", terminal: "t-shell" })

    expect(tabInFront(makeFocus({ tab: "tb-a", pane: null, terminal: "t-helper" }), "split")).toBe(false)
    expect(tabInFront(terminal, "split")).toBe(true)
    expect(tabInFront(terminal, "panel")).toBe(false)
  })
})

describe("lastSelection", () => {
  const older = makeSession({ sessionId: "ses_old", activeAt: 1 })
  const newer = makeSession({ sessionId: "ses_new", activeAt: 2 })
  const first = { ...makeGroup(makeSession()), key: "first" }
  const shown = { ...makeGroup(older), key: "shown", sessions: [older, newer], tops: [older, newer] }
  const groups = [first, shown]

  it("stays on the last opened project and its active tab, not the first project or the latest activity", () => {
    const tabs: ProjectTabsState = {
      byProject: { shown: { entries: [], activeKey: sessionTabKey(older.session), mru: [] } },
    }

    expect(lastSelection(groups, ["removed", "shown", "first"], tabs)).toEqual({ group: shown, top: older })
  })

  it("falls back to the project's main session, then to the first project", () => {
    expect(lastSelection(groups, ["shown"], EMPTY_PROJECT_TABS)).toEqual({ group: shown, top: newer })
    expect(lastSelection(groups, [], EMPTY_PROJECT_TABS)?.group).toBe(first)
    expect(lastSelection([], ["shown"], EMPTY_PROJECT_TABS)).toBeNull()
  })
})
