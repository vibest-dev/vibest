import { expect, test } from "vitest"

import type { PanelFile } from "./file-view.ts"
import {
  activePanelTab,
  closeTab,
  panelTabControls,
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

test("a full-screen selection and the adjacent preview occupy whole tabs after a resize", () => {
  const full = panelTabWindow(932, 8, 1, 7, 4)
  expect(full).toMatchObject({ first: 2, last: 8, left: 232, width: 928, fileWidth: 232 })
  const narrow = panelTabWindow(338, 7, 1, 6, 4)
  expect(narrow).toMatchObject({ first: 6, last: 7, width: 338, fileWidth: 222 })
  expect(panelTabWindow(338, 7, 1, 7, 4)).toEqual(narrow)
  expect(panelTabWindow(338, 7, 1, 0, 4)).toMatchObject({ first: 0, left: 0, last: 1 })
})

test("Overview, Agents, Issues and Files fit together at the default 1280px split", () => {
  for (const active of [0, 3]) {
    expect(panelTabWindow(486, 4, 0, active, 4)).toMatchObject({ first: 0, last: 3, left: 0, width: 486 })
  }
})

test("a README preview and all three default tabs stay visible at the 1280px split", () => {
  for (const selected of [0, 1, 2, 3]) {
    const strip = panelTabWindow(485, 3, 1, selected, 4)
    expect(strip).toMatchObject({ first: 0, last: 3, left: 0, width: 485 })
    expect(strip.fileWidth).toBeGreaterThanOrEqual(200)
    expect(strip.tabWidth).toBeGreaterThanOrEqual(90)
    expect(strip.tabWidth * 3 + strip.fileWidth + 12).toBeCloseTo(485)
  }
})

test("compact Agents shows close only on hover and keeps its full title", () => {
  for (const count of [3, 2]) {
    const { tabWidth } = panelTabWindow(485, count, 1, 1, 4)
    const selected = panelTabControls(tabWidth, 0, true, false)
    const hovered = panelTabControls(tabWidth, 0, true, true)

    expect(selected.close).toBe(false)
    expect(hovered.close).toBe(true)
    expect(tabWidth - hovered.left - hovered.right - 14 - 2 * hovered.gap - 24).toBeGreaterThanOrEqual(46)
  }
})

test("Issues 24 keeps room for the title when selected or hovered beside a preview", () => {
  const { tabWidth } = panelTabWindow(485, 3, 1, 2, 4)
  const selected = panelTabControls(tabWidth, 24, true, false)
  const hovered = panelTabControls(tabWidth, 24, true, true)

  expect(selected).toMatchObject({ close: false, badge: 24 })
  expect(hovered).toMatchObject({ close: true, badge: 0 })
  expect(panelTabControls(tabWidth, 24, false, true)).toEqual(hovered)
  expect(panelTabControls(tabWidth, 24, false, false)).toMatchObject({ close: false, badge: 24 })

  for (const slot of [selected, hovered]) {
    const trailing = slot.close ? 24 : 16
    const title = tabWidth - slot.left - slot.right - 14 - 2 * slot.gap - trailing
    expect(title).toBeGreaterThanOrEqual(44)
  }

  expect(panelTabControls(140, 24, true, false)).toMatchObject({ close: true, badge: 24 })
})

test("tabs share available space and scroll before losing their labels", () => {
  expect(panelTabWindow(408, 3, 0, 0, 4).tabWidth).toBeCloseTo(400 / 3)
  expect(panelTabWindow(360, 7, 0, 0, 4).tabWidth).toBe(112)
  expect(panelTabWindow(800, 3, 0, 0, 4).tabWidth).toBe(160)
  expect(panelTabWindow(644, 3, 1, 3, 4).tabWidth).toBeCloseTo(400 / 3)
  expect(panelTabWindow(360, 4, 2, 0, 4).tabWidth).toBe(112)
  const open = ["overview", "agents", "issues"] as const
  expect(tabClosable("overview", open)).toBe(false)
  expect(tabClosable("agents", open)).toBe(true)
})
