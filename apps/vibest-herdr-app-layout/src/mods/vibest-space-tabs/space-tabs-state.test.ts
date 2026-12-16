import type { SpaceInfo, TabInfo } from "herdr"
import { describe, expect, it } from "vitest"

import { spaceTabsState } from "./space-tabs-state.ts"

const makeTab = (overrides: Partial<TabInfo> = {}): TabInfo => ({
  id: "tb1",
  index: 1,
  name: "fix login",
  named: true,
  active: true,
  status: "working",
  panes: 1,
  zoomed: false,
  settled: false,
  settled_at: null,
  changed_at: null,
  working_since: null,
  ...overrides,
})

const makeSpace = (overrides: Partial<SpaceInfo> = {}): SpaceInfo => ({
  id: "sp1",
  index: 1,
  name: "api",
  named: false,
  folder: "",
  machine: null,
  branch: "main",
  active: true,
  status: null,
  tabs: [makeTab()],
  ...overrides,
})

describe("spaceTabsState", () => {
  it("lists the active space's tabs", () => {
    const space = makeSpace({
      id: "sp2",
      tabs: [
        makeTab({ id: "tb1", index: 1, name: "server", named: true, active: false, status: "done" }),
        makeTab({ id: "tb2", index: 2, name: "2", named: false, active: true, status: null }),
      ],
    })

    expect(spaceTabsState([makeSpace({ active: false }), space], [])).toEqual({
      spaceId: "sp2",
      tabs: [
        { key: "space-tab:tb1", tabId: "tb1", title: "server", controlName: "server", status: "done", active: false },
        {
          key: "space-tab:tb2",
          tabId: "tb2",
          title: "Terminal 2",
          controlName: "Terminal 2",
          status: null,
          active: true,
        },
      ],
    })
  })

  it("keeps a duplicate tab name tied to the same tab through reorder", () => {
    const first = makeTab({ id: "tb1", name: "Pi" })
    const second = makeTab({ id: "tb2", name: "Pi" })
    const names = (tabs: TabInfo[]) => spaceTabsState([makeSpace({ tabs })], []).tabs.map((tab) => tab.controlName)

    expect(names([first, second])).toEqual(["Pi (1)", "Pi (2)"])
    expect(names([second, first])).toEqual(["Pi (2)", "Pi (1)"])
  })

  it("is empty when the active space is the one that holds project conversations", () => {
    expect(spaceTabsState([makeSpace({ id: "vibest-projects" })], [])).toEqual({ spaceId: null, tabs: [] })
  })
})
