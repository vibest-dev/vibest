import { describe, expect, it } from "vitest"

import { type OpenSpace, spaceTabsState } from "../src/space-tabs.ts"

type Tab = OpenSpace["tabs"][number]

const tab = (over: Partial<Tab> = {}): Tab => ({
  id: "tb1",
  index: 1,
  name: "fix login",
  named: true,
  active: true,
  status: "working",
  ...over,
})

const space = (over: Partial<OpenSpace> = {}): OpenSpace => ({ id: "sp1", active: true, tabs: [tab()], ...over })

describe("spaceTabsState", () => {
  it("lists the active space's tabs", () => {
    const second = space({
      id: "sp2",
      tabs: [
        tab({ id: "tb1", index: 1, name: "server", named: true, active: false, status: "done" }),
        tab({ id: "tb2", index: 2, name: "2", named: false, active: true, status: null }),
      ],
    })

    expect(spaceTabsState([space({ active: false }), second], [])).toEqual({
      spaceId: "sp2",
      tabs: [
        { key: "space-tab:tb1", tabId: "tb1", title: "server", status: "done", active: false },
        {
          key: "space-tab:tb2",
          tabId: "tb2",
          title: "Terminal 2",
          status: null,
          active: true,
        },
      ],
    })
  })

  it("is empty when the active space is the one that holds project conversations", () => {
    expect(spaceTabsState([space({ id: "vibest-projects" })], [])).toEqual({ spaceId: null, tabs: [] })
  })
})
