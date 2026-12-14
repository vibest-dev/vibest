import type { PaneInfo, SpaceInfo } from "herdr"
import { describe, expect, it } from "vitest"

import { type FocusInfo, resolveActiveFocus, resolveFocusedVibestSession } from "./focus-target.ts"
import type { ProjectGroup } from "./project-groups.ts"
import { type SessionFields, sessionOf } from "./vibest-mock.ts"
import type { VibestSession } from "./vibest-model.ts"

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
    finishedTurns: null,
    to: [],
    ...overrides,
  })

const makeGroup = (session: VibestSession): ProjectGroup => ({
  key: "proj-abaopro",
  label: "abaopro",
  activity: "working",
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
})
