import { LOCAL, MINI, mockState, type SessionFields, sessionOf } from "@vibest/state/fakes/vibest-mock"
import { activateProjectTab, EMPTY_PROJECT_TABS, renameProjectTab, sessionTabKey } from "@vibest/state/project-tabs"
import type { VibestSession } from "@vibest/state/vibest-model"
import { describe, expect, it } from "vitest"

import { markPath } from "../../shared/icons.ts"
import { topbarState, type TopbarStateInput } from "./topbar-state.ts"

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

const input = (over: Partial<TopbarStateInput> = {}): TopbarStateInput => ({
  state: mockState(1),
  layout: layout({ hidden: false, active: "agents" }),
  page: "conversation",
  projectTabs: EMPTY_PROJECT_TABS,
  activeProjectKey: "proj-vibest",
  focused: makeSession(),
  terminal: null,
  ...over,
})

describe("topbarState", () => {
  it("names the shown conversation, a helper too", () => {
    expect(topbarState(input()).title).toEqual({
      text: "Main thread",
      controlName: "Pi · Main thread",
      harness: { icon: markPath("pi"), label: "Pi", tint: true },
      closable: false,
      machine: null,
    })

    const helper = makeSession({ sessionId: "ses_sub", parentSessionId: "ses_1", title: "Worker" })

    expect(topbarState(input({ focused: helper })).title?.text).toBe("Worker")
  })

  it("shows a renamed session's custom name in the top bar while helpers keep their own titles", () => {
    const base = activateProjectTab(EMPTY_PROJECT_TABS, "proj-vibest", {
      kind: "session",
      environmentId: LOCAL,
      sessionId: "ses_1",
      title: "Main thread",
      topLevel: true,
      running: true,
    })

    const projectTabs = renameProjectTab(
      base,
      "proj-vibest",
      sessionTabKey({ environmentId: LOCAL, sessionId: "ses_1" }),
      "Release check",
    )

    expect(topbarState(input({ projectTabs })).title?.text).toBe("Release check")

    const helper = makeSession({ sessionId: "ses_sub", parentSessionId: "ses_1", title: "Worker" })

    expect(topbarState(input({ projectTabs, focused: helper })).title?.text).toBe("Worker")
  })

  it("names the selected conversation from its stored tab while no session is known for the terminal", () => {
    const projectTabs = activateProjectTab(EMPTY_PROJECT_TABS, "proj-vibest", {
      kind: "session",
      environmentId: MINI,
      sessionId: "ses_away",
      title: "Relay",
      topLevel: true,
      running: true,
    })

    expect(topbarState(input({ projectTabs, focused: null })).title).toMatchObject({ text: "Relay", harness: null })
    expect(topbarState(input({ projectTabs, focused: null })).title?.machine).toBe("mac-mini")
  })

  it("names a terminal of the project", () => {
    expect(
      topbarState(
        input({ focused: null, terminal: { title: "Terminal 2", member: { environmentId: MINI, label: "mac-mini" } } }),
      ).title,
    ).toMatchObject({
      text: "Terminal 2",
      harness: { icon: markPath("shell") },
      machine: "mac-mini",
    })
  })

  it("shows New session, which closes, on the start page", () => {
    expect(topbarState(input({ page: "start" })).title).toEqual({
      text: "New session",
      controlName: "New session",
      harness: null,
      closable: true,
      machine: null,
    })
  })

  it("has no title on an empty project and without a project", () => {
    expect(topbarState(input({ page: "home" })).title).toBeNull()
    expect(topbarState(input({ activeProjectKey: null, focused: null })).title).toBeNull()
  })

  it("tells which panel is shown and whether the sidebar is hidden", () => {
    expect(topbarState(input())).toMatchObject({ shownPanel: "agents", sidebarHidden: false })
    expect(topbarState(input({ layout: layout({ hidden: true, active: "files" }, true) }))).toMatchObject({
      shownPanel: null,
      sidebarHidden: true,
    })
  })
})
