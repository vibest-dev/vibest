import { expect, it } from "vitest"

import { tabSeen } from "./tab-sight.ts"

it("tells a tab scrolled out of the strip from one in it", () => {
  const widths = [100, 100, 100]

  expect(tabSeen(widths, 1, 4, 0, 210)).toBe(true)
  expect(tabSeen(widths, 2, 4, 0, 210)).toBe(false)
  expect(tabSeen(widths, 0, 4, 104, 210)).toBe(false)
  expect(tabSeen(widths, 2, 4, 104, 210)).toBe(true)
})
