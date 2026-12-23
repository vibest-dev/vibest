import {
  activateProjectTab,
  closeProjectTab,
  EMPTY_PROJECT_TABS,
  findProjectForSession,
  lastActiveProjectTab,
  type LiveProjectSession,
  parseProjectTabs,
  previousProjectTab,
  projectTabAtIndex,
  type ProjectTabsState,
  pruneProjectTabs,
  type SessionTabEntry,
  sessionTabKey,
} from "../../src/project-tabs.ts"
import { LOCAL, MINI } from "../scenarios.ts"
import { answers } from "./case.ts"

const main = (sessionId: string, environmentId = LOCAL): SessionTabEntry => ({
  kind: "session",
  environmentId,
  sessionId,
  title: `Title of ${sessionId}`,
  topLevel: true,
  running: true,
})

const helper = (sessionId: string): SessionTabEntry => ({ ...main(sessionId), topLevel: false })

const live = (tab: SessionTabEntry, more: Partial<LiveProjectSession> = {}): LiveProjectSession => ({
  environmentId: tab.environmentId,
  sessionId: tab.sessionId,
  title: tab.title,
  projectKey: "shop",
  isTop: tab.topLevel,
  running: true,
  parentId: null,
  ...more,
})

const opened = (...tabs: readonly SessionTabEntry[]): ProjectTabsState =>
  tabs.reduce((state, tab) => activateProjectTab(state, "shop", tab), EMPTY_PROJECT_TABS)

const open = answers("activateProjectTab", (i: { state: ProjectTabsState; tab: SessionTabEntry; max: number }) =>
  activateProjectTab(i.state, "shop", i.tab, i.max),
)

const close = answers("closeProjectTab", (i: { state: ProjectTabsState; tab: string }) =>
  closeProjectTab(i.state, "shop", i.tab),
)

const prune = answers(
  "pruneProjectTabs",
  (i: {
    state: ProjectTabsState
    sessions: readonly LiveProjectSession[]
    pendingEnvironments: readonly string[] | null
    downEnvironments: readonly string[]
  }) =>
    pruneProjectTabs(i.state, {
      sessions: i.sessions,
      pendingEnvironments: i.pendingEnvironments === null ? null : new Set(i.pendingEnvironments),
      downEnvironments: new Set(i.downEnvironments),
    }),
)

const previous = answers("previousProjectTab", (i: { state: ProjectTabsState }) => previousProjectTab(i.state, "shop"))
const last = answers("lastActiveProjectTab", (i: { state: ProjectTabsState }) => lastActiveProjectTab(i.state, "shop"))

const nth = answers("projectTabAtIndex", (i: { state: ProjectTabsState; index: number }) =>
  projectTabAtIndex(i.state, "shop", i.index),
)

const projectOf = answers("findProjectForSession", (i: { state: ProjectTabsState; tab: SessionTabEntry }) =>
  findProjectForSession(i.state, i.tab),
)

const parse = answers("parseProjectTabs", (i: { stored: string }) => parseProjectTabs(i.stored))

const synced = { pendingEnvironments: [], downEnvironments: [] }

export const projectTabs = () => [
  open("a main session opens before the helpers and is selected", {
    state: opened(main("a"), helper("h")),
    tab: main("b"),
    max: 12,
  }),
  open("an open session keeps its place and takes its new title", {
    state: opened(main("a"), main("b")),
    tab: { ...main("a"), title: "Renamed" },
    max: 12,
  }),
  open("over the limit the helper used longest ago closes, never a running main session", {
    state: opened(main("a"), helper("h1"), helper("h2")),
    tab: helper("h3"),
    max: 3,
  }),
  close("closing the selected tab selects the tab that takes its place", {
    state: opened(main("a"), helper("h2"), helper("h1"), helper("h2")),
    tab: sessionTabKey(helper("h2")),
  }),
  close("closing another tab keeps the selection", {
    state: opened(main("a"), helper("h1"), helper("h2")),
    tab: sessionTabKey(helper("h1")),
  }),
  close("closing the only tab leaves the project without tabs", {
    state: opened({ ...main("a"), running: false }),
    tab: sessionTabKey(main("a")),
  }),
  close("a running main session does not close", { state: opened(main("a")), tab: sessionTabKey(main("a")) }),
  prune("every running main session has a tab, and titles follow the sessions", {
    state: opened(main("a"), helper("h")),
    sessions: [live(main("a"), { title: "Renamed" }), live(main("b")), live(helper("h"), { parentId: "a" })],
    ...synced,
  }),
  prune("a stopped session loses its tab and the tab used before it is selected", {
    state: opened(main("a"), main("b"), main("c"), main("a"), main("b")),
    sessions: [live(main("a")), live(main("b"), { running: false }), live(main("c"))],
    ...synced,
  }),
  prune("tabs of a machine that is still being read stay", {
    state: opened(main("a"), main("r", MINI)),
    sessions: [live(main("a"))],
    pendingEnvironments: [MINI],
    downEnvironments: [],
  }),
  prune("tabs of a machine that is down stay but do not run, so they can be closed", {
    state: opened(main("a"), main("r", MINI)),
    sessions: [live(main("a")), live(main("r", MINI))],
    pendingEnvironments: [],
    downEnvironments: [MINI],
  }),
  prune("a session that is a helper again loses its tab, and its parent is selected", {
    state: opened(main("parent"), main("other"), main("child")),
    sessions: [live(main("parent")), live(main("other")), live(helper("child"), { parentId: "parent" })],
    ...synced,
  }),
  previous("the previous tab is the one used last before the selected one", {
    state: opened(main("a"), main("b"), main("c"), main("a")),
  }),
  previous("one tab has no previous tab", { state: opened(main("a")) }),
  last("a project opens on the tab that was selected", { state: opened(main("a"), main("b"), main("a")) }),
  nth("Cmd-2 selects the second tab", { state: opened(main("a"), main("b")), index: 2 }),
  nth("Cmd-3 selects nothing when there are two tabs", { state: opened(main("a"), main("b")), index: 3 }),
  projectOf("a session belongs to the project it has a tab in", { state: opened(main("a")), tab: main("a") }),
  projectOf("a session without a tab belongs to no project", { state: opened(main("a")), tab: main("b") }),
  parse("saved tabs come back; an entry without its machine is left out", {
    stored: JSON.stringify({
      byProject: {
        shop: {
          entries: [helper("h"), main("a"), { kind: "session", sessionId: "old" }],
          activeKey: sessionTabKey(helper("h")),
          mru: [sessionTabKey(helper("h")), sessionTabKey(main("a"))],
        },
      },
    }),
  }),
  parse("text that is not saved tabs gives no tabs", { stored: "not json" }),
]
