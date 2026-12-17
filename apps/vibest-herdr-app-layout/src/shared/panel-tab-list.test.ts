import { expect, test } from "vitest"

import type { PanelFile } from "./file-view.ts"
import {
  activePanelTab,
  closeTab,
  panelTabControls,
  panelTabSize,
  panelTabStrip,
  ALL_TABS,
  tabClosable,
  moveTab,
  openTabs,
} from "./panel-tab-list.ts"

test("only some tabs are open until the user opens more", () => {
  expect(ALL_TABS.filter((tab) => !openTabs([]).includes(tab))).toEqual(["notes", "library", "files", "changes", "prs"])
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

test("overflow exposes partial tabs in the full strip and only scrolls to reveal the selection", () => {
  const widths = [88, 89, 88, 88, 136, 127, 192, 133, 128]
  const total = widths.reduce((sum, width) => sum + width + 4, -4)

  for (const room of [302, 485, 742]) {
    const first = panelTabStrip(room, widths, 0, 0, room - 1)
    expect(first).toMatchObject({ left: 0, fadeLeft: false, fadeRight: true })
    expect(first.hovered).toBeGreaterThan(0)

    const last = panelTabStrip(room, widths, 0, 8, 0)
    expect(last).toMatchObject({ left: total - room, fadeLeft: true, fadeRight: false })
    expect(last.hovered).toBeGreaterThanOrEqual(0)
    expect(panelTabStrip(room, widths, last.left, 7, 0)).toEqual(last)
  }
})

test("scrolling under a stationary pointer moves the hover target, including across gaps", () => {
  const widths = [88, 89, 88, 88, 136, 127, 192, 133, 128]
  const hover = (offset: number) => panelTabStrip(302, widths, offset, null, 40).hovered

  expect(hover(175)).toBe(2)
  expect(hover(235)).toBe(-1)
  expect(hover(267)).toBe(3)
  expect(hover(484)).toBe(5)
  expect(hover(627)).toBe(6)
  expect(hover(801)).toBe(7)
  expect(panelTabStrip(302, widths, 175, 8, 40).hovered).toBe(7)
  expect(panelTabStrip(302, widths, 175, null, null).hovered).toBe(-1)
})

test("a full-screen chat, built-in and file selection stays whole across resizes", () => {
  const widths = [128, 88, 89, 88, 104, 137, 192]

  for (const room of [192, 268, 338, 485, 668, 932]) {
    for (const selected of widths.keys()) {
      const start = widths.slice(0, selected).reduce((sum, width) => sum + width + 4, 0)
      const { left } = panelTabStrip(room, widths, 0, selected, null)
      expect(left).toBeLessThanOrEqual(start)
      expect(left + room).toBeGreaterThanOrEqual(start + widths[selected])
    }
  }
})

test("a wheel step cannot show fades when the default tabs and preview fit", () => {
  for (const widths of [
    [88, 89, 88],
    [88, 89, 88, 192],
  ]) {
    expect(panelTabStrip(485, widths, 20, null, 40)).toEqual({ left: 0, fadeLeft: false, fadeRight: false, hovered: 0 })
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
