import { describe, expect, it } from "vitest"

import { libraryColumns } from "./library-columns.ts"

describe("the Library's columns", () => {
  it("go before a name is cut, the size before the date", () => {
    const rows = [{ path: "preferences.md", modified: 0 }]
    const shown = (room: number) => libraryColumns(rows, room, true, { body: 14, meta: 12, fixed: 56 })

    expect(shown(400)).toMatchObject({ size: true })
    expect(shown(280)).toMatchObject({ size: false, date: expect.any(Number) })
    expect(shown(200)).toEqual({ size: false, date: null })
  })
})
