import { expect, test } from "vitest"

import { closeTab, moveTab, parseOpenTabs } from "./panel-tab-list.ts"

test("only some tabs are open until the user opens more", () => {
  expect(parseOpenTabs("")).toEqual(["agents", "changes"])
  expect(parseOpenTabs('["files","bogus","agents"]')).toEqual(["files", "agents"])
  expect(parseOpenTabs("[]")).toEqual(["agents", "changes"])
})

test("a dragged tab takes the place of the tab it is dragged onto", () => {
  expect(moveTab(["agents", "files", "changes"], "agents", "changes")).toEqual(["files", "changes", "agents"])
  expect(moveTab(["agents", "files", "changes"], "changes", "agents")).toEqual(["changes", "agents", "files"])
  expect(moveTab(["agents", "files"], "agents", "agents")).toEqual(["agents", "files"])
})

test("closing a tab shows its neighbour and never closes the last one", () => {
  expect(closeTab(["agents", "files", "changes"], "changes")).toEqual({ open: ["agents", "files"], next: "files" })
  expect(closeTab(["agents", "files"], "agents")).toEqual({ open: ["files"], next: "files" })
  expect(closeTab(["agents"], "agents")).toEqual({ open: ["agents"], next: null })
})
