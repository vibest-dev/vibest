import { describe, expect, it } from "vitest"

import { cutOf } from "../src/chat/card.tsx"
import { fittingIn } from "../src/chat/markdown.tsx"
import { popoverBottom, popoverRoom } from "../src/chat/waiting.tsx"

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

  it("caps the waiting list height to the room between the header and the pill, leaving unmeasured heights open", () => {
    expect(popoverRoom({ page: undefined, top: 0, keyboard: 0, dock: undefined, pillY: 0 })).toBeUndefined()
    expect(popoverRoom({ page: 0, top: 0, keyboard: 0, dock: 0, pillY: 0 })).toBeUndefined()
    expect(popoverRoom({ page: 844, top: 98, keyboard: 0, dock: undefined, pillY: 0 })).toBeUndefined()
    expect(popoverRoom({ page: 844, top: 98, keyboard: 0, dock: 150, pillY: 0 })).toBe(588)
    expect(popoverRoom({ page: 667, top: 90, keyboard: 280, dock: 150, pillY: 0 })).toBe(139)
    expect(popoverRoom({ page: 844, top: 98, keyboard: 310, dock: 180, pillY: 48 })).toBe(296)
    expect(popoverRoom({ page: 500, top: 100, keyboard: 200, dock: 150, pillY: 0 })).toBe(42)
    expect(popoverRoom({ page: 500, top: 100, keyboard: 320, dock: 150, pillY: 0 })).toBe(0)
  })

  it("places the waiting list directly above the pill row inside the full-screen overlay", () => {
    expect(popoverBottom({ keyboard: 0, dock: undefined, pillY: 0 })).toBe(0)
    expect(popoverBottom({ keyboard: 0, dock: 0, pillY: 0 })).toBe(0)
    expect(popoverBottom({ keyboard: 0, dock: 150, pillY: 0 })).toBe(150)
    expect(popoverBottom({ keyboard: 0, dock: 196, pillY: 56 })).toBe(140)
    expect(popoverBottom({ keyboard: 280, dock: 150, pillY: 0 })).toBe(430)
    expect(popoverBottom({ keyboard: 0, dock: 100, pillY: 140 })).toBe(0)
  })
})
