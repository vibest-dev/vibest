import { describe, expect, it } from "vitest"

import {
  branchOptions,
  changedFiles,
  diffRows,
  lineCounts,
  newFileLines,
  parseWorktrees,
  shownBranch,
} from "./changes-data.ts"

const PORCELAIN = [
  "worktree /repo",
  "HEAD 1111111aaaa",
  "branch refs/heads/main",
  "",
  "worktree /home/.vibest/worktrees/repo/ab12",
  "HEAD 2222222bbbb",
  "branch refs/heads/feat/cli",
  "",
  "worktree /home/.vibest/worktrees/repo/cd34",
  "HEAD 3333333cccc",
  "detached",
  "",
  "worktree /home/.vibest/worktrees/repo/gone",
  "HEAD 4444444dddd",
  "branch refs/heads/old",
  "prunable gitdir file points to non-existent location",
  "",
].join("\n")

describe("branch picker", () => {
  const options = branchOptions(parseWorktrees(PORCELAIN), [
    { directory: "/home/.vibest/worktrees/repo/ab12/", title: "Write the CLI" },
    { directory: "/repo", title: "Vibest/repo" },
  ])

  it("lists each live worktree's branch, labelled with the session that owns it", () => {
    expect(options).toEqual([
      { path: "/repo", name: "main", title: "Vibest/repo" },
      { path: "/home/.vibest/worktrees/repo/ab12", name: "feat/cli", title: "Write the CLI" },
      { path: "/home/.vibest/worktrees/repo/cd34", name: "detached 3333333", title: null },
    ])
  })

  it("shows the person's pick, else the focused session's worktree, else the root checkout", () => {
    const focused = "/home/.vibest/worktrees/repo/ab12"

    expect(shownBranch(options, focused, "/home/.vibest/worktrees/repo/cd34")?.name).toBe("detached 3333333")
    expect(shownBranch(options, focused, null)?.name).toBe("feat/cli")
    expect(shownBranch(options, "/elsewhere", null)?.name).toBe("main")
  })
})

describe("changed files", () => {
  it("joins the diff against the base with untracked files", () => {
    const files = changedFiles(
      "M\0src/a.ts\0A\0src/b.ts\0D\0old.ts\0",
      "3\t1\tsrc/a.ts\0" + "5\t0\tsrc/b.ts\0" + "0\t7\told.ts\0",
      ["notes.md"],
      lineCounts("       4 notes.md\n"),
    )

    expect(files.map((f) => [f.path, f.status, f.add, f.del, f.fresh])).toEqual([
      ["notes.md", "A", 4, 0, true],
      ["old.ts", "D", 0, 7, false],
      ["src/a.ts", "M", 3, 1, false],
      ["src/b.ts", "A", 5, 0, false],
    ])
  })
})

describe("diff rows", () => {
  it("numbers old and new lines from each hunk", () => {
    expect(diffRows(["@@ -10,2 +10,2 @@", " same", "-gone", "+came"])).toEqual([
      { kind: "@", text: "@@ -10,2 +10,2 @@" },
      { kind: " ", number: 10, text: "same" },
      { kind: "-", number: 11, text: "gone" },
      { kind: "+", number: 11, text: "came" },
    ])
  })

  it("shows a new file as all added lines", () => {
    expect(newFileLines("a\nb\n")).toEqual(["@@ -0,0 +1,2 @@", "+a", "+b"])
  })
})
