import { describe, expect, it } from "vitest"

import { branchLabel, changeTotals, parseStatus, shortFolder, syncLabel } from "../src/branch.ts"
import { changedFiles, newFileStat } from "../src/changed-files.ts"

describe("work context", () => {
  it("reads branch, upstream, ahead/behind and changed files from porcelain v2", () => {
    const s = parseStatus(
      [
        "# branch.oid 1234567890abcdef",
        "# branch.head feat/x",
        "# branch.upstream origin/feat/x",
        "# branch.ab +2 -1",
        "1 .M N... 100644 100644 100644 a b src/a.ts",
        "? new.ts",
      ].join("\n"),
    )

    expect(s).toEqual({ branch: "feat/x", head: "1234567", upstream: "origin/feat/x", ahead: 2, behind: 1 })
    expect(syncLabel({ ...s, files: 0, add: 0, del: 0, base: "main", commits: 3, remote: true })).toBe(
      "↑2 ↓1 · 3 ahead of main",
    )
  })

  it("a branch with no upstream, and a detached head", () => {
    const branch = parseStatus("# branch.oid abcdef1234\n# branch.head feat/x\n")
    const detached = parseStatus("# branch.oid abcdef1234\n# branch.head (detached)\n")
    const rest = { files: 0, add: 0, del: 0, base: "main", commits: 0, remote: true }

    expect(syncLabel({ ...branch, ...rest, remote: false })).toBe("")
    expect(syncLabel({ ...branch, ...rest, remote: false, commits: 2 })).toBe("2 ahead of main")
    expect(syncLabel({ ...branch, ...rest })).toBe("")
    expect(syncLabel({ ...branch, ...rest, commits: 2 })).toBe("no upstream · 2 ahead of main")
    expect(branchLabel(detached)).toBe("detached at abcdef1")
    expect(syncLabel({ ...detached, ...rest })).toBe("")
  })

  it("counts each untracked file in a new folder and its lines, like the Changes tab", () => {
    const files = changedFiles("M\0a.ts\0", "3\t1\ta.ts\0", [
      { path: "new/one.ts", stat: newFileStat("10\t0\tnew/one.ts\n") },
      { path: "new/two.ts", stat: newFileStat("10\t0\tnew/two.ts\n") },
      { path: "new/logo.png", stat: newFileStat("-\t-\tnew/logo.png\n") },
    ])

    expect(changeTotals(files)).toEqual({ files: 4, add: 23, del: 1 })
  })

  it("names the project folder by its leaf and a worktree by its last two segments", () => {
    expect(shortFolder("/src/vibest/", "/src/vibest")).toBe("vibest")
    expect(shortFolder("/home/me/.vibest/worktrees/vibest/11e8", "/src/vibest")).toBe("vibest/11e8")
  })
})
