import { describe, expect, it } from "vitest"

import { cutOf } from "../src/chat/card.tsx"
import { fittingIn } from "../src/chat/markdown.tsx"
import { popoverBox } from "../src/chat/waiting.tsx"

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

  it("places the waiting list above the pill row and caps its height to the room below the header", () => {
    expect(popoverBox({ page: undefined, top: 0, keyboard: 0, dock: undefined, pillY: 0 })).toEqual({
      bottom: 0,
      maxHeight: undefined,
    })
    expect(popoverBox({ page: 0, top: 0, keyboard: 0, dock: 0, pillY: 0 })).toEqual({
      bottom: 0,
      maxHeight: undefined,
    })
    expect(popoverBox({ page: 844, top: 98, keyboard: 0, dock: undefined, pillY: 0 })).toEqual({
      bottom: 0,
      maxHeight: undefined,
    })
    expect(popoverBox({ page: 844, top: 98, keyboard: 0, dock: 150, pillY: 0 })).toEqual({
      bottom: 150,
      maxHeight: 588,
    })
    expect(popoverBox({ page: 667, top: 90, keyboard: 280, dock: 150, pillY: 0 })).toEqual({
      bottom: 430,
      maxHeight: 139,
    })
    expect(popoverBox({ page: 844, top: 98, keyboard: 310, dock: 180, pillY: 48 })).toEqual({
      bottom: 442,
      maxHeight: 296,
    })
    expect(popoverBox({ page: 500, top: 100, keyboard: 200, dock: 150, pillY: 0 })).toEqual({
      bottom: 350,
      maxHeight: 42,
    })
    expect(popoverBox({ page: 500, top: 100, keyboard: 320, dock: 150, pillY: 0 })).toEqual({
      bottom: 470,
      maxHeight: 0,
    })
    expect(popoverBox({ page: 500, top: 100, keyboard: 0, dock: 100, pillY: 140 })).toEqual({
      bottom: 0,
      maxHeight: 392,
    })
  })
})
