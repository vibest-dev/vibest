import { describe, expect, it } from "vitest"

import { fitLayout, metrics } from "./metrics.ts"

const tree = (bar: number, lights: number[], header = 40, pad = 8) => ({
  id: "root",
  traffic_lights: lights,
  terminal_padding: [4, 4],
  children: [
    { id: "sidebar", children: [{ id: "sidebar-header", size: { px: bar } }] },
    {
      id: "workspace",
      children: [
        { id: "topbar", size: { px: bar } },
        {
          id: "workspace-body",
          padding: [pad, 0],
          children: [{ id: "terminals", content: { pane: { border: { width: 1 }, header: { height: header } } } }],
        },
        { id: "right-panel", size: { weight: 40 }, children: [{ id: "right-tabs", size: { px: bar } }] },
      ],
    },
  ],
})

describe("metrics", () => {
  it("keeps the bars at 36 and the pane head at 24 plus 4 above and below it, whatever the window height", () => {
    expect(metrics(tree(30, [13, 11]))).toEqual({ bar: 36, pad: 8, head: 32, searchTop: 9, lights: [13, 14] })
    expect(metrics(tree(32, [13, 12], 40, 4))).toEqual({ bar: 36, pad: 4, head: 32, searchTop: 5, lights: [13, 12] })
  })
})

describe("fitLayout", () => {
  const m = { bar: 36, pad: 8, head: 32, searchTop: 13, lights: [13, 14] as const }

  it("resizes the bars (including right-tabs) and the pane header, and moves the traffic lights", () => {
    expect(fitLayout(tree(30, [13, 11]), m)).toEqual(tree(36, [13, 14], 28))
  })

  it("returns nothing when the layout already fits", () => {
    expect(fitLayout(tree(36, [13, 14], 28), m)).toBeNull()
    expect(fitLayout(null, m)).toBeNull()
  })
})

describe("left gutter", () => {
  const m = { bar: 36, pad: 8, head: 32, searchTop: 13, lights: [13, 14] as const }

  const layout = (sidebarHidden: boolean, gutterHidden: boolean) => ({
    ...tree(36, [13, 14], 28),
    children: [
      { id: "sidebar", hidden: sidebarHidden },
      { id: "left-gutter", hidden: gutterHidden },
    ],
  })

  it("shows only while the sidebar is hidden, so the panes never touch the window edge", () => {
    expect(fitLayout(layout(true, true), m)?.children?.[1]).toEqual({ id: "left-gutter", hidden: false })
    expect(fitLayout(layout(false, false), m)?.children?.[1]).toEqual({ id: "left-gutter", hidden: true })
    expect(fitLayout(layout(false, true), m)).toBeNull()
  })
})
