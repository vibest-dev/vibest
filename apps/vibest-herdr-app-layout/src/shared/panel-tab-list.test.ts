import { expect, test } from "vitest"

import type { PanelFile } from "./file-view.ts"
import {
  activePanelTab,
  closeTab,
  panelTabControls,
  panelTabSize,
  panelTabWindow,
  ALL_TABS,
  tabClosable,
  moveTab,
  openTabs,
} from "./panel-tab-list.ts"

test("only some tabs are open until the user opens more", () => {
  expect(ALL_TABS.filter((tab) => !openTabs([]).includes(tab))).toEqual(["notes", "library", "files", "changes"])
  expect(openTabs([])).toEqual(["overview", "agents", "issues"])
  expect(openTabs(["files", "bogus", "agents", "files"])).toEqual(["overview", "files", "agents"])
  expect(openTabs(["agents", "overview"])).toEqual(["overview", "agents"])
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

test("tabs use their measured widths and leave spare room instead of stretching", () => {
  const widths = [88, 97, 92, 104, 137, 192]

  expect(panelTabWindow(932, widths, 5, 4, 0)).toEqual({ first: 0, last: 5, left: 0, width: 730 })
  expect(panelTabWindow(338, widths, 4, 4, 397)).toEqual({ first: 4, last: 5, left: 397, width: 333 })
  expect(panelTabWindow(338, widths, 5, 4, 0)).toEqual(panelTabWindow(338, widths, 4, 4, 397))
  expect(panelTabWindow(338, widths, 0, 4, 397)).toEqual({ first: 0, last: 2, left: 0, width: 285 })
})

test("selecting a visible tab stays put; an off-screen selection reveals its nearest neighbours", () => {
  const widths = [88, 97, 92, 110, 88, 144, 135, 192, 140, 137]
  const first = panelTabWindow(485, widths, 0, 4, 0)

  expect(panelTabWindow(485, widths, 3, 4, 0)).toEqual(first)
  expect(panelTabWindow(485, widths, 7, 4, 0)).toMatchObject({ first: 5, last: 7 })

  for (const [room, start] of [
    [302, 8],
    [485, 7],
    [742, 6],
  ]) {
    const end = panelTabWindow(room, widths, 9, 4, 0)
    expect(end).toMatchObject({ first: start, last: 9 })
    expect(panelTabWindow(room, widths, start, 4, end.left)).toEqual(end)
  }
})

test("a full-screen chat, built-in and file selection stays whole across resizes", () => {
  const widths = [128, 88, 97, 92, 104, 137, 192]

  for (const room of [192, 268, 338, 485, 668, 932]) {
    for (const selected of widths.keys()) {
      const { first, last, width, left } = panelTabWindow(room, widths, selected, 4, 0)
      expect(first).toBeLessThanOrEqual(selected)
      expect(last).toBeGreaterThanOrEqual(selected)
      expect(width).toBeLessThanOrEqual(room)
      expect(width).toBe(widths.slice(first, last + 1).reduce((sum, w) => sum + 4 + w, -4))
      expect(left).toBe(widths.slice(0, first).reduce((sum, w) => sum + 4 + w, 0))
    }
  }
})

test("Overview, Agents, Issues and a README preview fit at the default 1280px split", () => {
  for (const selected of [0, 1, 2, 3]) {
    expect(panelTabWindow(485, [88, 97, 92, 192], selected, 4, 0)).toEqual({ first: 0, last: 3, left: 0, width: 481 })
  }
})

test("tabs cap long names at one viewport and only simplify below a single readable tab", () => {
  expect(panelTabSize(932)).toMatchObject({ min: 88, max: 192, compact: false, previewMark: true })
  expect(panelTabSize(150)).toMatchObject({ min: 88, max: 150, compact: false, previewMark: true })
  expect(panelTabSize(88)).toMatchObject({ min: 88, max: 88, compact: false })
  expect(panelTabSize(64)).toEqual({ min: 64, max: 64, compact: true, previewMark: false })
})

test("Agents and Issues share one trailing slot for hover close or the count", () => {
  expect(panelTabControls(0, false)).toEqual({ close: false, badge: 0 })
  expect(panelTabControls(0, true)).toEqual({ close: true, badge: 0 })
  expect(panelTabControls(24, true)).toEqual({ close: true, badge: 0 })
  expect(panelTabControls(24, false)).toEqual({ close: false, badge: 24 })
  expect(tabClosable("overview", openTabs([]))).toBe(false)
  expect(tabClosable("agents", openTabs([]))).toBe(true)
})
