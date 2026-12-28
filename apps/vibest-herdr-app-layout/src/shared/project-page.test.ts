import { LOCAL, mockState, projectOf, sessionOf } from "@vibest/state/fakes/vibest-mock"
import { afterHold, closeStartPage, type HeldConversation, type StartRequest } from "@vibest/state/project-page"
import type { VibestSession, VibestState } from "@vibest/state/vibest-model"
import { describe, expect, it } from "vitest"

import { resolveSelection } from "./focus-target.ts"
import { projectGroups } from "./hc-tabs.ts"
import { PROJECT_HOME } from "./layout-tree.ts"
import { afterHeld, afterStart, leftProject, pageOverTab, ProjectPage, shownAfter } from "./project-page.ts"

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

  const goTo = (tab: string) => {
    const next = page.follow({
      tab,
      spaces: [{ id: "space", active: true, tabs: [{ id: "pi" }, { id: "grok" }] }],
      page: start,
      homeKey,
      covered: false,
      groups,
      note: "",
    })

    if (next.page === null) start = null

    return next.child
  }

  expect(goTo("pi")).toBe("start")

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
    expect(goTo("pi")).toBe(PROJECT_HOME)
  }

  expect(goTo("grok")).toBe("terminals")
  expect(start).toBeNull()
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

const SPACE = "vibest-shop"

const openWindow = () => {
  const page = new ProjectPage()
  let main: StartRequest | HeldConversation | null = null
  let tab: string | null = "mine"
  let covered = false

  const settle = (
    tops: readonly VibestSession[],
    tabs: readonly string[],
    ownPane: string | null,
    note = "",
  ): string => {
    const group = { ...base, tops }

    if (tab === null || !tabs.includes(tab)) tab = tabs[0] ?? null

    const spaces = tabs.length === 0 ? [] : [{ id: SPACE, active: true, tabs: tabs.map((id) => ({ id })) }]

    const next = page.follow({ tab, spaces, page: main, homeKey: null, covered, groups: [group], note })

    if (next.page !== undefined) main = next.page

    if (next.start) main = { ...formOf(false), originTab: tab }

    if (covered) return main ? "held under Attention" : "Attention"

    if (main && "session" in main) {
      const after = afterHold(group, main.session, (terminal) => terminal === ownPane || terminal === other.address)

      if (after === null) return "waiting"
      main = after === "start" ? { ...formOf(false), originTab: tab } : null

      if (after !== "start") tab = after.session.sessionId
    }

    if (main) return "start form"
    expect(next.child).not.toBe(PROJECT_HOME)

    const top = tops.find((s) => s.session.sessionId === tab)
    const terminal = tab === "shell"

    page.shown = shownAfter(page.shown, spaces[0], tab, top || terminal ? base.key : undefined, top ?? null)

    return tab ?? "nothing"
  }

  return {
    settle,
    chooseNew: () => {
      main = { ...formOf(true), originTab: tab }
    },
    choose: (next: string) => {
      tab = next
    },
    cover: (on: boolean) => {
      covered = on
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

  it("is held while Attention is open, which stays open, and is there again after it", () => {
    const { settle, cover } = openWindow()

    settle(mine("t1"), ["mine", ...tabs], "t1")
    cover(true)
    expect(settle(mine("t1"), tabs, null)).toBe("held under Attention")
    expect(settle(mine("t3"), [...tabs, "mine"], "t3")).toBe("held under Attention")
    cover(false)
    expect(settle(mine("t3"), [...tabs, "mine"], "t3")).toBe("mine")
  })

  it("stays selected while its computer is away", () => {
    const { settle } = openWindow()

    settle(mine("t1"), ["mine", ...tabs], "t1")
    expect(settle(mine("t1"), tabs, null, "Reconnecting to vibest…")).toBe("waiting")
    expect(settle(mine("t1"), [...tabs, "mine"], "t1")).toBe("mine")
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
  const shown = { projectKey: gone[0]!.key, spaceId: "bakery", tabId: "tab", session, terminal: "old" }
  const shopOnly = [{ id: "shop", active: true, tabs: [{ id: "shop-tab" }] }]

  expect(leftProject(shown, gone, shopOnly, "shop-tab", "Reconnecting to vibest…")).toBe(gone[0])
  expect(leftProject({ ...shown, session: null }, gone, shopOnly, "shop-tab", "Reconnecting to vibest…")).toBeNull()

  const back = projectGroups(listed((projectId) => `new-${projectId}`))

  expect(afterHold(gone[0]!, session, () => false)).toBeNull()
  expect(afterHold(back[0]!, session, () => true)).toBe(back[0]!.tops[0])
})

it("opens the project after its last plain terminal closed, but not under Attention or while disconnected", () => {
  const closed = (covered: boolean, note: string) => {
    const { settle, cover } = openWindow()

    settle([], ["shell"], null)
    cover(covered)

    return settle([], [], null, note)
  }

  expect(closed(false, "")).toBe("start form")
  expect(closed(true, "")).toBe("Attention")
  expect(closed(false, "Reconnecting to vibest…")).toBe("nothing")
})

it("opens the project when Attention is left after its last plain terminal closed", () => {
  const { settle, cover } = openWindow()

  settle([], ["shell"], null)
  cover(true)
  settle([], [], null)
  cover(false)
  expect(settle([], [], null)).toBe("start form")
})

it("keeps New session under Attention, and closes it when another tab is chosen", () => {
  const { settle, chooseNew, choose, cover } = openWindow()
  const tops = [conversation("mine", "t1"), other]

  settle(tops, ["mine", "other"], "t1")
  chooseNew()
  cover(true)
  choose("other")
  expect(settle(tops, ["mine", "other"], "t1")).toBe("held under Attention")
  cover(false)
  expect(settle(tops, ["mine", "other"], "t1")).toBe("other")
})

it("leaves the hold of a conversation only once its new tab is the active one", () => {
  const mine = conversation("mine", "t3")
  const group = { ...base, tops: [mine, other] }
  const tabs = new Map([["t2", "other"]])
  const step = (active: string | null) => afterHeld(group, mine.session, (terminal) => tabs.get(terminal), active)

  expect(step(null)).toBeNull()
  tabs.set("t3", "mine")
  expect(step(null)).toMatchObject({ session: mine, here: false })
  expect(step("other")).toMatchObject({ session: mine, here: false })
  expect(step("mine")).toMatchObject({ session: mine, here: true })
})

it("moves a page to the active tab only when the tab under it is gone", () => {
  const page = { ...formOf(true), originTab: "mine" }

  const over = (tabs: readonly string[]) =>
    pageOverTab(page, "other", [{ id: SPACE, active: true, tabs: tabs.map((id) => ({ id })) }])

  expect(over(["mine", "other"])).toBe(page)
  expect(over(["other"]).originTab).toBe("other")
})

it("remembers what is shown in a project's space, and nothing of a plain space", () => {
  const project = { id: SPACE, active: true, tabs: [{ id: "mine" }] }
  const mine = conversation("mine", "t1")
  const shown = shownAfter(null, project, "mine", base.key, mine)

  expect(shown).toEqual({
    projectKey: base.key,
    session: mine.session,
    terminal: "t1",
    spaceId: SPACE,
    tabId: "mine",
  })
  expect(shownAfter(shown, project, "mine", undefined, null)).toBe(shown)
  expect(shownAfter(shown, { ...project, id: "vibest-docs" }, "x", undefined, null)).toBeNull()
  expect(shownAfter(shown, { ...project, id: "sp1" }, "x", base.key, mine)).toBeNull()
  expect(shownAfter(shown, undefined, null, base.key, mine)).toBeNull()
})

describe("a restart that is over before the window draws again", () => {
  const plain = (active: boolean) => ({ id: "sp1", active, tabs: [{ id: "shell" }] })
  const shop = (active: boolean) => ({ id: SPACE, active, tabs: [{ id: "mine" }, { id: "other" }] })
  const groups = (address: string | null) => [{ ...base, tops: [conversation("mine", address), other] }]

  const follow = (page: ProjectPage, now: Partial<Parameters<ProjectPage["follow"]>[0]>) =>
    page.follow({ tab: "shell", spaces: [], page: null, homeKey: null, covered: false, groups: [], note: "", ...now })

  const opened = () => {
    const page = new ProjectPage()

    page.shown = shownAfter(null, shop(true), "mine", base.key, conversation("mine", "t1"))

    return page
  }

  const held = { child: "start", page: { key: base.key, session: { sessionId: "mine" } } }

  it("holds the conversation, whichever tab Herdr went to", () => {
    const back = { groups: groups("t3"), note: "Reconnecting to vibest…" }

    expect(follow(opened(), { ...back, spaces: [plain(true), shop(false)] })).toMatchObject(held)
    expect(follow(opened(), { ...back, tab: "other", spaces: [shop(true)] })).toMatchObject(held)
    expect(follow(opened(), { ...back, tab: "mine", spaces: [shop(true)] })).toEqual({ child: "terminals" })
  })

  it("keeps the hold while the active tab changes", () => {
    const page = opened()

    const hold = follow(page, {
      groups: groups("t1"),
      tab: "other",
      spaces: [{ ...shop(true), tabs: [{ id: "other" }] }],
    })

    expect(hold).toMatchObject(held)
    expect(follow(page, { groups: groups("t3"), page: hold.page!, spaces: [plain(true), shop(false)] })).toEqual({
      child: "start",
    })
  })

  it("lets the person go to another space or conversation", () => {
    expect(follow(opened(), { groups: groups("t1"), spaces: [plain(true), shop(false)] })).toEqual({
      child: "terminals",
    })
    expect(follow(opened(), { groups: groups("t1"), tab: "other", spaces: [shop(true)] })).toEqual({
      child: "terminals",
    })
  })

  it("does not take a conversation without a terminal for a restart", () => {
    expect(follow(opened(), { groups: groups(null), tab: "other", spaces: [shop(true)] })).toEqual({
      child: "terminals",
    })
  })

  it("lets the person choose another conversation from Attention after a new terminal came into the open tab", () => {
    const page = opened()
    const now = { groups: groups("t3"), spaces: [shop(true)] }

    expect(follow(page, { ...now, tab: "mine", covered: true })).toEqual({ child: "terminals" })
    expect(follow(page, { ...now, tab: "other" })).toEqual({ child: "terminals" })
  })

  it("lets the person choose another space from Attention after it", () => {
    const page = opened()
    const spaces = [plain(true), shop(false)]

    expect(follow(page, { groups: groups("t3"), covered: true, spaces })).toMatchObject(held)
    expect(follow(page, { groups: groups("t3"), spaces })).toEqual({ child: "terminals" })
  })
})

it("keeps the start form until the restarted conversation has a pane, not for the address of its closed terminal", () => {
  const step = (address: string | null) =>
    afterStart({ ...base, tops: [conversation("mine", address)] }, formOf(false), (terminal) => terminal === "t3")

  expect(step("t1")).toBeNull()
  expect(step(null)).toBeNull()
  expect(step("t3")).toMatchObject({ terminal: "t3", session: { address: "t3" } })
})
