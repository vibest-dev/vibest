import { expect, test } from "vitest"

import type { PanelFile } from "../src/panel-file.ts"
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
} from "../src/panel-tabs.ts"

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
  const count = 9
  const total = count * 140 + (count - 1) * 4

  for (const [room, cut] of [
    [302, 2],
    [485, 3],
    [742, 5],
  ] as const) {
    const first = panelTabStrip(room, count, 0, 0, room - 1)
    expect(first).toEqual({ left: 0, fadeLeft: false, fadeRight: true, hovered: cut })

    const last = panelTabStrip(room, count, 0, 8, 0)
    expect(last).toEqual({ left: total - room, fadeLeft: true, fadeRight: false, hovered: 8 - cut })
    expect(panelTabStrip(room, count, last.left, 7, 0)).toEqual(last)
  }
})

test("scrolling under a stationary pointer moves the hover target, including across gaps", () => {
  const hover = (offset: number) => panelTabStrip(302, 9, offset, null, 40).hovered

  expect(hover(99)).toBe(0)
  expect(hover(100)).toBe(-1)
  expect(hover(103)).toBe(-1)
  expect(hover(104)).toBe(1)
  expect(hover(248)).toBe(2)
  expect(hover(392)).toBe(3)
  expect(panelTabStrip(302, 9, 175, 8, 40).hovered).toBe(7)
  expect(panelTabStrip(302, 9, 175, null, null).hovered).toBe(-1)
})

test("a full-screen chat, built-in and file selection stays whole across resizes", () => {
  for (const room of [64, 139, 140, 192, 268, 338, 485, 668, 932]) {
    const width = Math.min(room, 140)

    for (let selected = 0; selected < 7; selected++) {
      const start = selected * (width + 4)
      const { left } = panelTabStrip(room, 7, 0, selected, null)
      expect(left).toBeLessThanOrEqual(start)
      expect(left + room).toBeGreaterThanOrEqual(start + width)
    }
  }
})

test("a wheel step cannot show fades or hover a nonexistent tab when the tabs fit", () => {
  for (const count of [3, 4]) {
    expect(panelTabStrip(600, count, 20, null, 40)).toEqual({ left: 0, fadeLeft: false, fadeRight: false, hovered: 0 })
    expect(panelTabStrip(600, count, 20, null, 599).hovered).toBe(-1)
  }
})

test("all tabs keep one width until even a single tab cannot fit", () => {
  expect(panelTabSize(932)).toEqual({ width: 140, compact: false })
  expect(panelTabSize(140)).toEqual({ width: 140, compact: false })
  expect(panelTabSize(139)).toEqual({ width: 139, compact: true })
  expect(panelTabSize(64)).toEqual({ width: 64, compact: true })
})

test("Agents and Issues share one trailing slot for hover close or the count", () => {
  expect(panelTabControls(0, false)).toEqual({ close: false, badge: 0 })
  expect(panelTabControls(0, true)).toEqual({ close: true, badge: 0 })
  expect(panelTabControls(24, true)).toEqual({ close: true, badge: 0 })
  expect(panelTabControls(24, false)).toEqual({ close: false, badge: 24 })
  expect(tabClosable("overview", openTabs([]))).toBe(false)
  expect(tabClosable("agents", openTabs([]))).toBe(true)
})
