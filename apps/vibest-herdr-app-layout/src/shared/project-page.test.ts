import { expect, it } from "vitest"

import { resolveSelection } from "./focus-target.ts"
import { PROJECT_HOME } from "./layout-tree.ts"
import { projectGroups } from "./project-groups.ts"
import { closeStartPage, type PagePane, type PageTab, ProjectPage, type StartRequest } from "./project-page.ts"
import { LOCAL, mockState, projectOf, sessionOf } from "./vibest-mock.ts"

const sessions = ["pi", "grok"].map((harness) =>
  sessionOf({ projectId: "shop", sessionId: harness, harness, address: harness }),
)

const groups = projectGroups({
  ...mockState(1),
  projects: ["shop", "docs"].map((projectId) => projectOf({ projectId, directory: `/${projectId}` })),
  sessions,
})

const docs = groups[1]!

const request: StartRequest = {
  key: docs.key,
  label: "docs",
  fresh: false,
  places: [],
  environmentId: LOCAL,
  launched: null,
}

const shop = (selected: string, ids = ["pi", "grok", "docs-tab"]) => [
  {
    id: "shop",
    active: true,
    tabs: ids.map((id) => ({ id, active: id === selected, name: id === "docs-tab" ? "docs" : id })),
  },
]

const fixture = () => {
  const commands: [string, Record<string, string>][] = []
  const panes: PagePane[] = [{ pane: "docs-pane", tab: "docs-tab", mod: "vibest-start", terminal: null }]
  let stored: PageTab | null = null

  const page = new ProjectPage({
    slot: {
      get: () => stored,
      set: (value) => {
        stored = value
      },
    },
    panes: () => panes,
    run: (name, args) => commands.push([name, args]),
  })

  return { page, commands, panes }
}

it.each([
  ["grok", "Overview", "grok"],
  ["grok", "Overview", "pi"],
  ["grok", "New session", "grok"],
  ["grok", "New session", "pi"],
  ["pi", "Overview", "grok"],
  ["pi", "New session", "grok"],
])("shop %s → docs %s → Go to shop %s", (previous, from, to) => {
  const { page, commands } = fixture()
  const original = shop(previous, ["pi", "grok"])
  let start: StartRequest | null = request
  let homeKey: string | null = null
  const sync = () => page.sync(shop("docs-tab"), start, homeKey)

  page.open(original, docs.label)
  expect(commands).toEqual([["tab.new", { space: "shop", name: "docs", mod: "vibest-start" }]])
  expect(page.sync(original, start, homeKey)?.child).toBe("start")
  expect(sync()?.child).toBe("start")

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
    expect(sync()).toEqual({ key: docs.key, child: PROJECT_HOME, start: null })
  }

  expect(page.sync(shop(to), start, homeKey)).toBeNull()
  page.leave()
  expect(commands.slice(1)).toEqual([["tab.close", { id: "docs-tab" }]])
  expect(resolveSelection(groups, new Set([to]))?.top?.address).toBe(to)
})

it("Esc leaves the same page tab selected; switching empty projects reuses it", () => {
  const { page, commands } = fixture()
  page.open(shop("grok", ["pi", "grok"]), "docs")
  const before = page.sync(shop("docs-tab"), request, null)
  expect(before?.child).toBe("start")
  expect(page.sync(shop("docs-tab"), request, null)).toEqual(before)

  const overview = page.sync(shop("docs-tab"), null, docs.key)
  expect(overview?.child).toBe(PROJECT_HOME)
  expect(page.sync(shop("docs-tab"), null, docs.key)).toEqual(overview)
  expect(commands).toHaveLength(1)
  page.open(shop("docs-tab"), "blog")
  expect(commands.slice(1)).toEqual([["tab.rename", { id: "docs-tab", name: "blog" }]])
})

it("never claims an existing start tab or closes a page tab that now contains a terminal", () => {
  const { commands, page, panes } = fixture()
  page.open(shop("grok"), "docs")
  expect(page.sync(shop("docs-tab"), request, null)).toBeNull()
  page.leave()
  expect(commands).toHaveLength(1)
  page.open(shop("grok", ["pi", "grok"]), "docs")
  expect(page.sync(shop("docs-tab"), request, null)?.child).toBe("start")
  panes.push({ tab: "docs-tab", pane: "shell-pane", terminal: "shell" })
  page.leave()
  expect(commands).toHaveLength(2)
})

it("uses the project page alone when there is no native space", () => {
  const { page, commands } = fixture()
  page.open([], "docs")
  expect(page.sync([], request, null)?.child).toBe("start")
  expect(page.sync([], null, docs.key)?.child).toBe(PROJECT_HOME)
  page.leave()
  expect(commands).toEqual([])
})
