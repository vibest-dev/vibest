import { describe, expect, it } from "vitest"

import { sidebarRevealIndex } from "./sidebar-reveal.ts"

describe("sidebarRevealIndex", () => {
  it("scrolls the shared list to the row in use", () => {
    expect(sidebarRevealIndex(0, 3, 1, 2, -1)).toBe(3)
    expect(sidebarRevealIndex(0, 0, 0, -1, -1)).toBe(-1)
  })

  it("scrolls the shared list to the active space, after the projects and the spaces header", () => {
    expect(sidebarRevealIndex(0, 3, 1, -1, 0)).toBe(6)
    expect(sidebarRevealIndex(0, 0, 0, -1, 2)).toBe(5)
  })

  it("counts the pinned rows and their header, which stand first", () => {
    expect(sidebarRevealIndex(2, 3, 0, 1, -1)).toBe(2)
    expect(sidebarRevealIndex(2, 3, 0, 2, -1)).toBe(4)
    expect(sidebarRevealIndex(2, 3, 0, -1, 0)).toBe(8)
  })
})
