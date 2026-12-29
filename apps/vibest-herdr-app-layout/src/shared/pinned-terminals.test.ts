import { LOCAL, projectOf, sessionOf } from "@vibest/state/fakes/vibest-mock"
import { projectGroups } from "@vibest/state/project-groups"
import { activateProjectTab, EMPTY_PROJECT_TABS } from "@vibest/state/project-tabs"
import { type SidebarRow, sidebarRows } from "@vibest/state/sidebar-rows"
import type { VibestState } from "@vibest/state/vibest-model"
import { describe, expect, it } from "vitest"

import { type ContextMenuItem, topbarTabContextItems } from "./context-menu-items.ts"
import { isPinned, pinnedTerminals } from "./pinned-terminals.ts"

const session = (sessionId: string, projectId: string) =>
  sessionOf({ sessionId, title: sessionId, projectId, address: `t-${sessionId}` })

const state: VibestState = {
  note: "",
  localEnvironmentId: LOCAL,
  localKind: null,
  environments: [],
  projects: ["shop", "garden"].map((projectId) => projectOf({ projectId, directory: `/${projectId}` })),
  sessions: [session("plan", "shop"), session("review", "shop"), session("paint", "garden")],
}

const groups = projectGroups(state)

const tabs = state.sessions.reduce((all, { session: { environmentId, sessionId, title } }) => {
  const key = groups.find((g) => g.sessions.some((s) => s.session.sessionId === sessionId))!.key

  return activateProjectTab(all, key, {
    kind: "session",
    environmentId,
    sessionId,
    title,
    topLevel: true,
    running: true,
  })
}, EMPTY_PROJECT_TABS)

type Terminal = Parameters<typeof isPinned>[0]

const terminalOf = (sessionId: string, pin = ""): Terminal => ({
  address: `t-${sessionId}`,
  labels: { "vibest.session": sessionId, "herdr.pinned": pin },
  selection: null,
})

const menuOf = (terminal: Terminal): ContextMenuItem[] =>
  topbarTabContextItems({
    tab: { kind: "space-tab", tabId: "tab", spaceId: "space" },
    spaceTabCount: 0,
    terminal: { address: terminal.address, pinned: isPinned(terminal) },
  })

const pressPin = (terminal: Terminal, label: string): Terminal => {
  const item = menuOf(terminal).find((each) => each.kind === "action" && each.label === label)

  if (item?.kind !== "action" || item.action.kind !== "pin-terminal") throw new Error(`no ${label}`)

  return terminalOf(terminal["labels"]["vibest.session"], item.action.pinned ? "1" : "")
}

const pinnedRows = (terminals: Terminal[]): string[] =>
  sidebarRows({
    state,
    groups,
    tabs,
    foldedProjects: [],
    terminals: [],
    pinnedTerminals: pinnedTerminals(terminals),
    selected: null,
  }).pinned.map((row: SidebarRow) => (row.kind === "project" ? row.group.label : row.title))

describe("a pin from the menu of a row", () => {
  it.each([
    ["a conversation", "review", "review"],
    ["a project with one agent", "paint", "garden"],
  ])("puts %s in Pinned, and Unpin takes it out", (_, sessionId, name) => {
    const plain = terminalOf(sessionId)

    expect(pinnedRows([plain])).toEqual([])

    const pinned = pressPin(plain, "Pin")

    expect(pinnedRows([pinned])).toEqual([name])
    expect(pinnedRows([pressPin(pinned, "Unpin")])).toEqual([])
  })
})
