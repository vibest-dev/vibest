import {
  fileSize,
  folderKey,
  libraryEntries,
  type LibraryColumn,
  type LibraryEntry,
  libraryRows,
  type LibrarySort,
  modifiedDate,
  recentFiles,
  sortBy,
} from "../../src/library.ts"
import { answers } from "./case.ts"

const parsed = answers("libraryEntries", (i: { output: string }) => libraryEntries(i.output))

const recent = answers("recentFiles", (i: { entries: readonly LibraryEntry[] }) =>
  recentFiles(i.entries).map((entry) => entry.path),
)

const clicked = answers("sortBy", (i: { sort: LibrarySort; column: LibraryColumn }) => sortBy(i.sort, i.column))

const rows = answers(
  "libraryRows",
  (i: { entries: readonly LibraryEntry[]; open: readonly string[]; sort: LibrarySort }) =>
    libraryRows(i.entries, new Set(i.open.map(folderKey)), i.sort).map((entry) => entry.path),
)

const day = answers("modifiedDate", (i: { time: number }) => modifiedDate(i.time))
const size = answers("fileSize", (i: { bytes: number }) => fileSize(i.bytes))

const output = [
  "f 20 12 notes.md",
  "f 51 11 preferences.md",
  "d 0 15 artifacts",
  "f 4096 14 artifacts/report 1.md",
  "f 900 17 artifacts/plan.md",
  "d 0 16 memory",
  "f 99 10 memory/MEMORY.md",
  "f 7 9 memory/old.md",
].join("\n")

const entries = libraryEntries(output)
const byName: LibrarySort = { column: "name", descending: false }

export const library = () => [
  parsed("the files and folders of a project as the shell lists them", { output }),
  recent("the five newest files, wherever they are", { entries }),
  rows("folders come first, and a closed folder hides what is in it", { entries, open: [], sort: byName }),
  rows("an open folder shows its files under it", { entries, open: ["artifacts"], sort: byName }),
  rows("by size the biggest file comes first, and folders stay on top", {
    entries,
    open: ["artifacts"],
    sort: { column: "size", descending: true },
  }),
  rows("by date the newest comes first", { entries, open: [], sort: { column: "modified", descending: true } }),
  clicked("a click on Size sorts from big to small", { sort: byName, column: "size" }),
  clicked("a second click turns the order around", { sort: { column: "size", descending: true }, column: "size" }),
  clicked("a click on Name sorts from A to Z", { sort: { column: "size", descending: true }, column: "name" }),
  day("a date is a month and a day", { time: Date.UTC(2026, 1, 3, 12) }),
  size("less than a kilobyte is written in bytes", { bytes: 1023 }),
  size("one digit after the point", { bytes: 1536 }),
  size("a whole number has none", { bytes: 4 * 1024 ** 2 }),
]
