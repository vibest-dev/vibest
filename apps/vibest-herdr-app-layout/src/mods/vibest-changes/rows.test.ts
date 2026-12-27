import type { ChangedFile } from "@vibest/state/changed-files"
import type { FileGroup } from "@vibest/state/changes"
import { expect, it } from "vitest"

import { changeRowKey, changeRowName, changeRows, keptFile } from "./rows.ts"

const changed = (path: string, add: number, del: number): ChangedFile => ({
  path,
  status: "M",
  add,
  del,
  binary: false,
  fresh: false,
})

const groups: FileGroup[] = [
  { kind: "staged", title: "Staged", files: [changed("a.ts", 1, 2), changed("b.ts", 3, 0)] },
  { kind: "unstaged", title: "Unstaged", files: [changed("a.ts", 5, 5)] },
]

it("lists each group with its totals and, unless it is folded, its files", () => {
  const rows = changeRows(groups, new Set(["staged"]))

  expect(rows.map(changeRowKey)).toEqual(["staged", "unstaged", "unstaged:a.ts"])
  expect(rows[0]).toMatchObject({ add: 4, del: 2 })
  expect(changeRows(groups, new Set()).map(changeRowKey)).toEqual([
    "staged",
    "staged:a.ts",
    "staged:b.ts",
    "unstaged",
    "unstaged:a.ts",
  ])
})

it("names each row by its path, what happened to it, and whether it is staged", () => {
  const names = changeRows(groups, new Set(["unstaged"])).map((row) => changeRowName(row, new Set(["unstaged"])))

  expect(names).toEqual(["Collapse Staged", "a.ts, Modified, staged", "b.ts, Modified, staged", "Expand Unstaged"])
})

it("keeps the open file through a refresh, with what was read anew", () => {
  const open = { kind: "unstaged", file: changed("a.ts", 0, 0) } as const

  expect(keptFile(groups, open)).toEqual({ kind: "unstaged", file: changed("a.ts", 5, 5) })
  expect(keptFile(groups.slice(0, 1), open)).toEqual({ kind: "staged", file: changed("a.ts", 1, 2) })
  expect(keptFile(groups, null)).toEqual({ kind: "staged", file: changed("a.ts", 1, 2) })
  expect(keptFile([], open)).toBeNull()
})
