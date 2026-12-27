import { type Entry, TOTAL } from "@vibest/state/file-tree"
import { describe, expect, it } from "vitest"

import { changedMarks, treeRows } from "./rows.ts"

const file = (name: string): Entry => ({ name, dir: false })
const folder = (name: string): Entry => ({ name, dir: true })

const entries = new Map([
  ["", [folder("src"), folder("docs"), file("README.md")]],
  ["src", [folder("api"), file("main.ts")]],
  ["src/api", [file("read.ts")]],
])

const drawn = (open: readonly string[]) =>
  treeRows(entries, new Set(open)).map(({ path, depth }) => `${"  ".repeat(depth)}${path}`)

describe("the rows of the file tree", () => {
  it("lists what open folders hold below them, one step in", () => {
    expect(drawn([])).toEqual(["src", "docs", "README.md"])
    expect(drawn(["src", "src/api"])).toEqual([
      "src",
      "  src/api",
      "    src/api/read.ts",
      "  src/main.ts",
      "docs",
      "README.md",
    ])
  })

  it("leaves out an open folder inside a closed one, and one that is not read yet", () => {
    expect(drawn(["src/api", "docs"])).toEqual(["src", "docs", "README.md"])
  })

  it("stops at the limit of the whole tree", () => {
    const many = new Map([
      ["", [folder("a"), file("z")]],
      ["a", Array.from({ length: TOTAL }, (_, n) => file(String(n)))],
    ])

    expect(treeRows(many, new Set(["a"]))).toHaveLength(TOTAL)
  })
})

describe("the changed files of a folder", () => {
  it("names those below the folder by path, and counts the ones past the limit", () => {
    const marks = Object.fromEntries(
      Array.from({ length: 70 }, (_, n) => [`/repo/app/${String(69 - n).padStart(2, "0")}`, "A"]),
    )

    const { shown, more } = changedMarks({ ...marks, "/repo/other": "M", "/repo/apple": "M" }, "/repo/app/")

    expect(shown[0]).toEqual({ full: "/repo/app/00", rel: "00", mark: "A" })
    expect(shown).toHaveLength(60)
    expect(more).toBe(10)
  })

  it("has none without a folder", () => {
    expect(changedMarks({ "/a": "M" }, null)).toEqual({ shown: [], more: 0 })
  })
})
