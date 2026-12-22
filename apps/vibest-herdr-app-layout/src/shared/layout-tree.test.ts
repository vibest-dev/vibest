import { expect, test } from "vitest"

import { panelMode, panelVisibility, toggledPanelMode } from "./layout-tree.ts"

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
