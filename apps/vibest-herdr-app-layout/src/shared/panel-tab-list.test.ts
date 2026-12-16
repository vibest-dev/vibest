import { expect, test } from "vitest"

import type { PanelFile } from "./file-view.ts"
import {
  activePanelTab,
  closeTab,
  FILE_TAB_MAX,
  labelsFit,
  tabClosable,
  tabWidth,
  moveTab,
  parseOpenTabs,
} from "./panel-tab-list.ts"

test("only some tabs are open until the user opens more", () => {
  expect(parseOpenTabs("")).toEqual(["overview", "agents", "issues", "changes"])
  expect(parseOpenTabs('["files","bogus","agents"]')).toEqual(["overview", "files", "agents"])
  expect(parseOpenTabs("[]")).toEqual(["overview", "agents", "issues", "changes"])
  expect(parseOpenTabs('["agents","overview"]')).toEqual(["overview", "agents"])
})

test("a dragged tab takes the place of the tab it is dragged onto", () => {
  expect(moveTab(["agents", "files", "changes"], "agents", "changes")).toEqual(["files", "changes", "agents"])
  expect(moveTab(["agents", "files", "changes"], "changes", "agents")).toEqual(["changes", "agents", "files"])
  expect(moveTab(["agents", "files"], "agents", "agents")).toEqual(["agents", "files"])
  expect(moveTab(["overview", "agents", "files"], "files", "overview")).toEqual(["overview", "agents", "files"])
})

test("closing a tab shows its neighbour and never closes the last one", () => {
  expect(closeTab(["agents", "files", "changes"], "changes")).toEqual({ open: ["agents", "files"], next: "files" })
  expect(closeTab(["agents", "files"], "agents")).toEqual({ open: ["files"], next: "files" })
  expect(closeTab(["agents"], "agents")).toEqual({ open: ["agents"], next: null })
  expect(closeTab(["overview", "agents"], "overview")).toEqual({ open: ["overview", "agents"], next: null })
})

test("activePanelTab locates built-in tabs across first, middle, last, and reordered positions", () => {
  const open = ["agents", "changes", "files"] as const

  expect(activePanelTab(open, [], "agents", null)).toEqual({ index: 0, key: "tab:agents" })
  expect(activePanelTab(open, [], "changes", null)).toEqual({ index: 1, key: "tab:changes" })
  expect(activePanelTab(open, [], "files", null)).toEqual({ index: 2, key: "tab:files" })

  const reordered = moveTab(open, "agents", "files")

  expect(activePanelTab(reordered, [], "agents", null)).toEqual({ index: 2, key: "tab:agents" })
})

test("activePanelTab locates open file tabs after built-in tabs and distinguishes machines", () => {
  const open = ["agents", "changes"] as const
  const localA: PanelFile = { path: "/repo/a.ts", on: null }
  const remoteA: PanelFile = { path: "/repo/a.ts", on: "mac-mini" }
  const localB: PanelFile = { path: "/repo/b.ts", on: null }

  expect(activePanelTab(open, [localA, remoteA], "agents", localA)).toEqual({ index: 2, key: "file::/repo/a.ts" })
  expect(activePanelTab(open, [localA, remoteA], "agents", remoteA)).toEqual({
    index: 3,
    key: "file:mac-mini:/repo/a.ts",
  })
  expect(activePanelTab(open, [localA, remoteA, localB], null, localB)).toEqual({ index: 4, key: "file::/repo/b.ts" })
})

test("activePanelTab returns -1 when no open built-in or file tab matches", () => {
  const open = ["agents", "changes"] as const
  const file: PanelFile = { path: "/repo/missing.ts", on: null }
  const existing: PanelFile = { path: "/repo/a.ts", on: null }

  expect(activePanelTab(open, [], "issues", null)).toEqual({ index: -1, key: null })
  expect(activePanelTab(open, [], null, null)).toEqual({ index: -1, key: null })
  expect(activePanelTab(open, [existing], "agents", file)).toEqual({ index: -1, key: null })
})

test("three tabs keep their labels in a 480 px panel; five open tabs do not fit", () => {
  expect(
    labelsFit(
      ["Overview", "Agents", "Changes"].map((l) => tabWidth(l, l === "Overview" ? 0 : 28)),
      408,
      8,
    ),
  ).toBe(true)
  expect(
    labelsFit(
      ["Overview", "Agents", "Changes", "Issues 8", "Notes"].map((l) => tabWidth(l, l === "Overview" ? 0 : 28)),
      408,
      8,
    ),
  ).toBe(false)
})

test("a long file name counts only as wide as its capped tab", () => {
  const widths = [
    ...["Overview", "Agents", "Changes"].map((l) => tabWidth(l, l === "Overview" ? 0 : 28)),
    tabWidth("a-very-long-generated-module-name-for-testing.ts", 28, FILE_TAB_MAX),
  ]

  expect(widths.at(-1)).toBe(FILE_TAB_MAX)
  expect(labelsFit(widths, 528, 8)).toBe(true)
})

test("all closable tabs reserve their hover targets before deciding whether to fold labels", () => {
  const open = ["overview", "agents", "changes"] as const

  expect(labelsFit([tabWidth("Overview", 0), tabWidth("Issues 8", 28)], 296, 8)).toBe(true)
  expect(tabClosable("overview", open)).toBe(false)
  expect(tabClosable("agents", open)).toBe(true)
  expect(
    labelsFit(
      ["Overview", "Agents", "Changes"].map((l) => tabWidth(l, l === "Overview" ? 0 : 28)),
      296,
      8,
    ),
  ).toBe(false)
})
