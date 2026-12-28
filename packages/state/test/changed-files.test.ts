import { describe, expect, it } from "vitest"

import { changedFiles, lineCounts, newFileStat } from "../src/changed-files.ts"

describe("changed files", () => {
  it("joins the diff against the base with untracked files", () => {
    const files = changedFiles(
      "M\0src/a.ts\0A\0src/b.ts\0D\0old.ts\0",
      "3\t1\tsrc/a.ts\0" + "5\t0\tsrc/b.ts\0" + "0\t7\told.ts\0",
      [
        { path: "notes.md", stat: newFileStat("4\t0\tnotes.md\n") },
        { path: "logo.png", stat: newFileStat("-\t-\tlogo.png\n") },
      ],
    )

    expect(files.map((f) => [f.path, f.status, f.add, f.del, f.fresh])).toEqual([
      ["logo.png", "A", 0, 0, true],
      ["notes.md", "A", 4, 0, true],
      ["old.ts", "D", 0, 7, false],
      ["src/a.ts", "M", 3, 1, false],
      ["src/b.ts", "A", 5, 0, false],
    ])
  })

  it("reads the lines of many new files from one listing, whatever their names hold", () => {
    expect([...lineCounts("/dev/null:0\nnotes.md:12\na b/new\nline:3:1\n")]).toEqual([
      ["/dev/null", 0],
      ["notes.md", 12],
      ["a b/new\nline:3", 1],
    ])
  })
})
