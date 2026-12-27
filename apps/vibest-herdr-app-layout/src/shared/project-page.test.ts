import { LOCAL, mockState, projectOf, sessionOf } from "@vibest/state/fakes/vibest-mock"
import {
  afterHold,
  closeStartPage,
  type HeldConversation,
  projectAfterLastTab,
  type ShownConversation,
  type StartRequest,
} from "@vibest/state/project-page"
import type { VibestSession, VibestState } from "@vibest/state/vibest-model"
import { describe, expect, it } from "vitest"

import { resolveSelection } from "./focus-target.ts"
import { projectGroups } from "./hc-tabs.ts"
import { PROJECT_HOME } from "./layout-tree.ts"
import { leftProject, ProjectPage } from "./project-page.ts"

it.each(["New session", "Overview"])("Go to selects Grok in shop from docs %s", (from) => {
  const sessions = ["pi", "grok"].map((harness) =>
    sessionOf({ projectId: "shop", sessionId: harness, harness, address: harness }),
  )

  const groups = projectGroups({
    ...mockState(1),
    projects: ["shop", "docs"].map((projectId) => projectOf({ projectId, directory: `/${projectId}` })),
    sessions,
  })

  const docs = groups[1]!
  const page = new ProjectPage()

  let start: StartRequest | null = {
    key: docs.key,
    label: "docs",
    fresh: false,
    places: [],
    environmentId: LOCAL,
    launched: null,
    originTab: "pi",
  }

  let homeKey: string | null = null

  expect(page.sync("pi", start, homeKey)?.child).toBe("start")

  if (from === "Overview") {
    closeStartPage(groups, start, {
      setStart: (value) => {
        start = value
      },
      restore: () => expect.unreachable(),
      overview: (group) => {
        homeKey = group.key
      },
    })
    expect(start).toBeNull()
    expect(page.sync("pi", start, homeKey)).toEqual({ key: docs.key, child: PROJECT_HOME, start: null })
  }

  expect(page.sync("grok", start, homeKey)).toBeNull()
  expect(resolveSelection(groups, new Set(["grok"]))?.top).toBe(sessions[1])
})

const base = projectGroups(mockState(1))[0]!
const conversation = (name: string, address: string | null) => sessionOf({ sessionId: name, title: name, address })
const other = conversation("other", "t2")

const formOf = (fresh: boolean): StartRequest => ({
  key: base.key,
  label: base.label,
  fresh,
  places: [],
  environmentId: LOCAL,
  launched: null,
  originTab: null,
})

const openWindow = () => {
  const page = new ProjectPage()
  let main: StartRequest | HeldConversation | null = null
  let shown: ShownConversation | null = null
  let tab: string | null = "mine"

  const settle = (tops: readonly VibestSession[], tabs: readonly string[], ownPane: string | null): string => {
    const group = { ...base, tops }

    if (tab === null || !tabs.includes(tab)) tab = tabs[0] ?? null

    if (main && !tabs.includes(main.originTab ?? "")) main = { ...main, originTab: tab }

    if (!page.sync(tab, main, null)) {
      const spaces = tabs.length === 0 ? [] : [{ id: "space", active: true, tabs: tabs.map((id) => ({ id })) }]
      const left = projectAfterLastTab(shown, [group], spaces)

      if (left && shown) main = { key: left.key, session: shown.session, since: 0, originTab: tab }
    }

    if (main && "session" in main) {
      const next = afterHold(group, main.session, (terminal) => terminal === ownPane || terminal === other.address)

      if (next === null) return "waiting"
      main = next === "start" ? { ...formOf(false), originTab: tab } : null

      if (next !== "start") tab = next.session.sessionId
    }

    if (main) return "start form"
    const top = tops.find((s) => s.session.sessionId === tab)

    shown = top && tab !== null ? { projectKey: base.key, spaceId: "space", tabId: tab, session: top.session } : null

    return tab ?? "nothing"
  }

  return {
    settle,
    chooseNew: () => {
      main = { ...formOf(true), originTab: tab }
    },
  }
}

describe.each([
  { project: "alone in its project", others: [], tabs: [] },
  { project: "beside another conversation", others: [other], tabs: ["other"] },
])("a conversation $project", ({ others, tabs }) => {
  const mine = (address: string | null) => [conversation("mine", address), ...others]

  it("stays selected while another program takes it over", () => {
    const { settle } = openWindow()

    expect(settle(mine("t1"), ["mine", ...tabs], "t1")).toBe("mine")
    expect(settle(mine("t1"), tabs, null)).toBe("waiting")
    expect(settle(mine(null), tabs, null)).toBe("waiting")
    expect(settle(mine("t3"), tabs, null)).toBe("waiting")
    expect(settle(mine("t3"), [...tabs, "mine"], "t3")).toBe("mine")
  })

  it("gives way to New session chosen during the wait", () => {
    const { settle, chooseNew } = openWindow()

    settle(mine("t1"), ["mine", ...tabs], "t1")
    expect(settle(mine("t1"), tabs, null)).toBe("waiting")
    chooseNew()
    expect(settle(mine(null), tabs, null)).toBe("start form")
    expect(settle(mine("t3"), [...tabs, "mine"], "t3")).toBe("start form")
  })

  it("shows no form before its stop is recorded", () => {
    const { settle } = openWindow()

    settle(mine("t1"), ["mine", ...tabs], "t1")
    expect(settle(mine("t1"), tabs, null)).toBe("waiting")
    expect(settle(others, tabs, null)).toBe(others.length === 0 ? "start form" : "other")
  })
})

it("stays on its project and conversation when agents of two projects restart before vibestd is listed again", () => {
  const listed = (address: (projectId: string) => string | null): VibestState => ({
    ...mockState(1),
    note: "Reconnecting to vibest…",
    projects: ["bakery", "shop"].map((projectId) => projectOf({ projectId, directory: `/${projectId}` })),
    sessions: ["bakery", "shop"].map((projectId) => ({
      ...sessionOf({ projectId, sessionId: projectId, title: projectId, address: "old" }),
      address: address(projectId),
    })),
  })

  const gone = projectGroups(listed(() => null))
  const { session } = gone[0]!.tops[0]!
  const shown = { projectKey: gone[0]!.key, spaceId: "bakery", tabId: "tab", session }
  const shopOnly = [{ id: "shop", active: true, tabs: [{ id: "shop-tab" }] }]

  expect(leftProject(shown, gone, shopOnly, "Reconnecting to vibest…")).toBe(gone[0])
  expect(leftProject({ ...shown, session: null }, gone, shopOnly, "Reconnecting to vibest…")).toBeNull()

  const back = projectGroups(listed((projectId) => `new-${projectId}`))

  expect(afterHold(gone[0]!, session, () => false)).toBeNull()
  expect(afterHold(back[0]!, session, () => true)).toBe(back[0]!.tops[0])
})
