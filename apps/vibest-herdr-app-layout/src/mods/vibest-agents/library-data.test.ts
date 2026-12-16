import { expect, test } from "vitest"

import { fileSize, folderKey, libraryEntries, libraryRows, recentFiles } from "./library-data.ts"

test("recent files include nested documents while the table respects folder folds", () => {
  const entries = libraryEntries(
    "f 20 12 notes.md\nd 0 15 artifacts\nf 4096 14 artifacts/report 1.md\nd 0 16 memory\nf 99 11 memory/MEMORY.md\n",
  )

  const recent = recentFiles(entries)
  expect(recent.map((e) => e.path)).toEqual(["artifacts/report 1.md", "notes.md", "memory/MEMORY.md"])
  expect(recent[0]).toMatchObject({ modified: 14000, size: 4096 })
  expect(fileSize(4096)).toBe("4 KB")
  expect(libraryRows(entries, new Set(), false).map((e) => e.path)).toEqual(["artifacts", "memory", "notes.md"])
  expect(libraryRows(entries, new Set([folderKey("artifacts")]), true).map((e) => e.path)).toEqual([
    "memory",
    "artifacts",
    "artifacts/report 1.md",
    "notes.md",
  ])
})
