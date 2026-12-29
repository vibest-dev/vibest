import { describe, expect, it } from "vitest"

import { CONTENT_MIN, isNarrowList, LIST_MAX, LIST_MIN, listBounds, NARROW_LIST } from "./beside-bounds.ts"

describe("beside list bounds", () => {
  it("switches to narrow overlay below 720px and keeps wide side-by-side at or above 720px", () => {
    expect(isNarrowList(0)).toBe(false)
    expect(isNarrowList(500)).toBe(true)
    expect(isNarrowList(NARROW_LIST - 1)).toBe(true)
    expect(isNarrowList(NARROW_LIST)).toBe(false)
    expect(isNarrowList(1100)).toBe(false)
  })

  it("clamps the drawn list width so content keeps readable room and restores preferred width when wider", () => {
    expect(listBounds(0, LIST_MAX).size).toBe(LIST_MAX)
    expect(listBounds(920, LIST_MAX).size).toBe(LIST_MAX)
    expect(listBounds(500, LIST_MAX).size).toBe(500 - CONTENT_MIN)
    expect(listBounds(300, LIST_MAX).size).toBe(LIST_MIN)
    expect(listBounds(920, 280).size).toBe(280)
  })
})
