import { expect, test } from "vitest"

import type { PanelFile } from "../src/panel-file.ts"
import {
  activePanelTab,
  closeTab,
  panelTabControls,
  ALL_TABS,
  tabClosable,
  moveTab,
  openTabs,
} from "../src/panel-tabs.ts"

test("only some tabs are open until the user opens more", () => {
  expect(ALL_TABS.filter((tab) => !openTabs([]).includes(tab))).toEqual([
    "notes",
    "library",
    "files",
    "changes",
    "prs",
    "attention",
  ])
  expect(openTabs([])).toEqual(["overview", "agents", "issues"])
  expect(openTabs(["files", "bogus", "agents", "files"])).toEqual(["overview", "files", "agents"])
  expect(openTabs(["agents", "overview"])).toEqual(["overview", "agents"])
  expect(openTabs(["overview", "attention", "agents"])).toEqual(["overview", "attention", "agents"])
  expect(tabClosable("attention", openTabs(["overview", "attention"]))).toBe(true)
  expect(moveTab(["overview", "agents", "attention"], "attention", "agents")).toEqual([
    "overview",
    "attention",
    "agents",
  ])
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

test("Agents and Issues share one trailing slot for hover close or the count", () => {
  expect(panelTabControls(0, false)).toEqual({ close: false, badge: 0 })
  expect(panelTabControls(0, true)).toEqual({ close: true, badge: 0 })
  expect(panelTabControls(24, true)).toEqual({ close: true, badge: 0 })
  expect(panelTabControls(24, false)).toEqual({ close: false, badge: 24 })
  expect(tabClosable("overview", openTabs([]))).toBe(false)
  expect(tabClosable("agents", openTabs([]))).toBe(true)
})
