import { issueFile } from "@vibest/state/panel-file"
import { describe, expect, it } from "vitest"

import {
  CONTENT_MIN,
  DOUBLE_MS,
  DOUBLE_SLOP,
  isNarrowList,
  LIST_MAX,
  LIST_MIN,
  listBounds,
  NARROW_LIST,
  RecentListOpen,
} from "./beside-bounds.ts"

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

  it("keeps a freshly opened list item when the second press lands at the same spot", () => {
    const recent = new RecentListOpen()
    const item = issueFile("env-1", { issueId: "iss-2", number: 2 })

    recent.notePress({ x: 300, y: 200 }, 1000)
    recent.record("issues", item, 1020)

    expect(recent.take("issues", { x: 300 + DOUBLE_SLOP, y: 200 - DOUBLE_SLOP }, 1000 + DOUBLE_MS)).toEqual(item)
    expect(recent.take("issues", { x: 300, y: 200 }, 1000 + DOUBLE_MS)).toBeNull()
  })

  it("ignores a second press that moved too far, arrived late, or landed on another tab", () => {
    const recent = new RecentListOpen()
    const item = issueFile("env-1", { issueId: "iss-2", number: 2 })

    recent.notePress({ x: 300, y: 200 }, 1000)
    recent.record("issues", item, 1020)
    expect(recent.take("issues", { x: 300 + DOUBLE_SLOP + 1, y: 200 }, 1100)).toBeNull()

    recent.notePress({ x: 300, y: 200 }, 2000)
    recent.record("issues", item, 2020)
    expect(recent.take("issues", { x: 300, y: 200 }, 2000 + DOUBLE_MS + 1)).toBeNull()

    recent.notePress({ x: 300, y: 200 }, 3000)
    recent.record("issues", item, 3020)
    expect(recent.take("library", { x: 300, y: 200 }, 3100)).toBeNull()

    recent.notePress({ x: 300, y: 200 }, 4000)
    recent.clearPress()
    recent.record("issues", item, 4020)
    expect(recent.take("issues", { x: 300, y: 200 }, 4100)).toBeNull()
  })
})
