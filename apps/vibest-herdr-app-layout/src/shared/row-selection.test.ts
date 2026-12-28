import { describe, expect, it } from "vitest"

import { RowSelection } from "./row-selection.ts"

const selectionOf = (...rows: string[]) => {
  const selection = new RowSelection<string>((row) => row)
  selection.follow(rows)

  return selection
}

describe("the selected row of a list", () => {
  it("starts at the first row and stops at both ends", () => {
    const selection = selectionOf("a", "b", "c")

    expect(selection.row).toBe("a")
    selection.select(selection.index - 1)
    expect(selection.row).toBe("a")
    selection.select(selection.index + 1)
    expect(selection.row).toBe("b")
    selection.select(100)
    expect(selection.row).toBe("c")
  })

  it("stays on its row when rows come, go or change places, and returns to the first when it is gone", () => {
    const selection = selectionOf("a", "b", "c")

    selection.select(1)
    selection.follow(["a", "a/1", "a/2", "b", "c"])
    expect(selection.row).toBe("b")
    selection.follow(["c", "b", "a"])
    expect(selection.row).toBe("b")
    selection.follow(["c", "a"])
    expect(selection.row).toBe("c")
  })

  it("looks at no row when nothing was selected yet, or when it is given the same rows", () => {
    let looks = 0
    const rows = Array.from({ length: 5_000 }, (_, n) => String(n))

    const selection = new RowSelection<string>((row) => {
      looks++

      return row
    })

    selection.follow(rows)
    selection.follow(rows)
    expect(looks).toBe(0)
  })

  it("passes over the rows that take no mark, and starts again at the first that does", () => {
    const selection = new RowSelection<string>(
      (row) => row,
      (row) => !row.endsWith(":"),
    )

    const rows = ["a:", "a1", "b:", "b1", "b2"]

    selection.follow(rows)
    expect(selection.row).toBe("a1")
    selection.select(selection.index - 1)
    expect(selection.row).toBe("a1")
    selection.select(selection.index + 1)
    expect(selection.row).toBe("b1")
    selection.select(selection.index + 1)
    selection.restart()
    selection.follow([...rows])
    expect(selection.row).toBe("a1")
    expect(selection.pick("b:")).toBeUndefined()
  })

  it("picks a row by its key, and keeps the selection for a key that is gone", () => {
    const selection = selectionOf("a", "b")

    expect(selection.pick("b")).toBe("b")
    expect(selection.pick("x")).toBeUndefined()
    expect(selection.row).toBe("b")
  })
})
