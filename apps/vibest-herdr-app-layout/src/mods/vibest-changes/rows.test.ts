import type { ChangedFile } from "@vibest/state/changed-files"
import type { FileGroup } from "@vibest/state/changes"
import { expect, it } from "vitest"

import { changeRowKey, changeRows } from "./rows.ts"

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
