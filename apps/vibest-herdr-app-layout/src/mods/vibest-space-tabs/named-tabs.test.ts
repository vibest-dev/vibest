import { expect, it } from "vitest"

import { namedTabs } from "./named-tabs.ts"

it("numbers same-titled tabs from left to right after a reorder", () => {
  const first = { id: "tb1", index: 1, name: "Pi", named: true, active: true, status: "working" }
  const second = { ...first, id: "tb2" }

  const names = (tabs: (typeof first)[]) =>
    namedTabs([{ id: "sp1", active: true, tabs }], []).tabs.map((tab) => tab.controlName)

  expect(names([first, second])).toEqual(["Pi (1)", "Pi (2)"])
  expect(names([second, first])).toEqual(["Pi (1)", "Pi (2)"])
})
