import { expect, test } from "vitest"

import {
  fileSize,
  folderKey,
  libraryEntries,
  libraryRows,
  recentFiles,
  sortBy,
  type LibrarySort,
} from "./library-data.ts"

const initial: LibrarySort = { column: "name", descending: false }

test("column headers sort siblings by size or modification time, then reverse on the next click", () => {
  const entries = libraryEntries("f 10 22 notes.md\nf 51 11 preferences.md\nf 20 31 summary.md\n")
  const names = (sort: LibrarySort) => libraryRows(entries, new Set(), sort).map((e) => e.path)
  const size = sortBy(initial, "size")
  expect(names(size)).toEqual(["preferences.md", "summary.md", "notes.md"])
  expect(names(sortBy(size, "size"))).toEqual(["notes.md", "summary.md", "preferences.md"])
  const modified = sortBy(size, "modified")
  expect(names(modified)).toEqual(["summary.md", "notes.md", "preferences.md"])
  expect(names(sortBy(modified, "modified"))).toEqual(["preferences.md", "notes.md", "summary.md"])
})

test("recent files include nested documents while the table respects folder folds", () => {
  const entries = libraryEntries(
    "f 20 12 notes.md\nd 0 15 artifacts\nf 4096 14 artifacts/report 1.md\nd 0 16 memory\nf 99 11 memory/MEMORY.md\n",
  )

  const recent = recentFiles(entries)
  expect(recent.map((e) => e.path)).toEqual(["artifacts/report 1.md", "notes.md", "memory/MEMORY.md"])
  expect(recent[0]).toMatchObject({ modified: 14000, size: 4096 })
  expect(fileSize(4096)).toBe("4 KB")
  expect(libraryRows(entries, new Set(), initial).map((e) => e.path)).toEqual(["artifacts", "memory", "notes.md"])
  expect(libraryRows(entries, new Set([folderKey("artifacts")]), sortBy(initial, "name")).map((e) => e.path)).toEqual([
    "memory",
    "artifacts",
    "artifacts/report 1.md",
    "notes.md",
  ])
})
