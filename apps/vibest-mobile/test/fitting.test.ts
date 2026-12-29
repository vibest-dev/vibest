import { describe, expect, it } from "vitest"

import { cutOf } from "../src/chat/card.tsx"
import { fittingIn } from "../src/chat/markdown.tsx"

describe("what has to fit on a small phone", () => {
  it("gives a table's narrow columns their width and shares the rest", () => {
    expect(fittingIn(320, [116, 72, 360])).toEqual([116, 72, 124])
    expect(fittingIn(320, [100, 72, 90])).toEqual([100, 72, 90])
  })

  it("cuts a card between two answers, never through one", () => {
    expect(cutOf([140, 218, 296], 320)).toBe(320)
    expect(cutOf([140, 218, 296], 290)).toBe(222)
    expect(cutOf([296, 140, 218], 290)).toBe(222)
    expect(cutOf([], 300)).toBe(300)
    expect(cutOf([140, 218], 100)).toBe(100)
  })
})
