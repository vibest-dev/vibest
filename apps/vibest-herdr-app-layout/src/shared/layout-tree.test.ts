import { expect, test } from "vitest"

import {
  layoutSteps,
  MAIN,
  panelMode,
  panelVisibility,
  RIGHT_STACK,
  toggledPanelMode,
  WORKSPACE,
} from "./layout-tree.ts"

test("full screen keeps a tab strip above either the chat or the panel", () => {
  const visible = (mode: Parameters<typeof panelVisibility>[0]) =>
    Object.entries(panelVisibility(mode))
      .filter(([, shown]) => shown)
      .map(([id]) => id)

  expect(visible("split")).toEqual(["workspace-main", "right-panel"])
  expect(visible("panel")).toEqual(["right-panel"])
  expect(visible("chat")).toEqual(["workspace-main", "chat-tabs"])
  expect(visible("hidden")).toEqual(["workspace-main"])

  for (const mode of ["panel", "chat", "split", "hidden"] as const) {
    const children = Object.entries(panelVisibility(mode)).map(([id, shown]) => ({ id, hidden: !shown }))
    expect(panelMode({ children })).toBe(mode)
  }
})

test("toggling the panel hides it from full-screen files and shows it beside a full-screen chat", () => {
  expect(toggledPanelMode("panel")).toBe("hidden")
  expect(toggledPanelMode("split")).toBe("hidden")
  expect(toggledPanelMode("chat")).toBe("split")
  expect(toggledPanelMode("hidden")).toBe("split")
})

test("switches the view first, then the middle and the panel of a project, also in full screen", () => {
  const layout = (view: string, main: string) => ({
    children: [
      { id: WORKSPACE, active: view },
      { id: "workspace-main", hidden: true, children: [{ id: MAIN, active: main }] },
      { id: RIGHT_STACK, active: "agents" },
    ],
  })

  const project = { [MAIN]: "start", [RIGHT_STACK]: "agents" }

  expect(layoutSteps(layout("hub-view", "terminals"), "project-view", project)).toEqual([
    { stack: WORKSPACE, child: "project-view" },
  ])
  expect(layoutSteps(layout("project-view", "terminals"), "project-view", project)).toEqual([
    { stack: MAIN, child: "start" },
  ])
  expect(layoutSteps(layout("project-view", "start"), "project-view", project)).toEqual([])
  expect(layoutSteps(layout("hub-view", "terminals"), "hub-view", project)).toEqual([])
})
