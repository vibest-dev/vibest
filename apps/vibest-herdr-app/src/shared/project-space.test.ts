import type { TabInfo } from "herdr"
import { describe, expect, it } from "vitest"

import { isProjectSpace, isProjectTab, isVibestOnlySpace } from "./project-space.ts"

const tab = (id: string): TabInfo => ({
  id,
  index: 1,
  name: id,
  named: true,
  active: false,
  status: null,
  panes: 1,
  zoomed: false,
  settled: false,
  settled_at: null,
  changed_at: null,
  working_since: null,
})

describe("project space", () => {
  it("knows the project space and tabs on any machine", () => {
    expect(isProjectSpace("vibest-projects")).toBe(true)
    expect(isProjectSpace("mac-mini/vibest-projects")).toBe(true)
    expect(isProjectSpace("sp123")).toBe(false)
    expect(isProjectTab("mac-mini/vibest-01af")).toBe(true)
    expect(isProjectTab("tb123")).toBe(false)
    expect(isProjectTab(null)).toBe(false)
  })
})

describe("isVibestOnlySpace", () => {
  const sessions = new Set(["t1", "mac-mini/t21s"])

  it("hides the project space on any machine", () => {
    expect(isVibestOnlySpace({ id: "vibest-projects", tabs: [] }, [], new Set())).toBe(true)
    expect(isVibestOnlySpace({ id: "mac-mini/vibest-projects", tabs: [] }, [], new Set())).toBe(true)
  })

  it("hides a space whose terminals all belong to live Vibest sessions", () => {
    const space = { id: "mac-mini/sp1", tabs: [tab("mac-mini/tb1"), tab("mac-mini/tb2")] }

    const panes = [
      { tab: "mac-mini/tb1", terminal: "mac-mini/t21s" },
      { tab: "mac-mini/tb2", terminal: "t1" },
      { tab: "other-tb", terminal: "plain-term" },
    ]

    expect(isVibestOnlySpace(space, panes, sessions)).toBe(true)
  })

  it("keeps a pure plain terminal space visible", () => {
    const space = { id: "sp-plain", tabs: [tab("tb1")] }
    const panes = [{ tab: "tb1", terminal: "t99" }]

    expect(isVibestOnlySpace(space, panes, sessions)).toBe(false)
  })

  it("keeps a mixed space with both Vibest and plain terminals visible", () => {
    const space = { id: "sp-mixed", tabs: [tab("tb1"), tab("tb2")] }

    const panes = [
      { tab: "tb1", terminal: "t1" },
      { tab: "tb2", terminal: "t99" },
    ]

    expect(isVibestOnlySpace(space, panes, sessions)).toBe(false)
  })

  it("keeps an empty space or mod-pane-only space visible", () => {
    expect(isVibestOnlySpace({ id: "sp-empty", tabs: [] }, [], sessions)).toBe(false)
    expect(isVibestOnlySpace({ id: "sp-mod", tabs: [tab("tb1")] }, [{ tab: "tb1", terminal: null }], sessions)).toBe(
      false,
    )
  })
})
