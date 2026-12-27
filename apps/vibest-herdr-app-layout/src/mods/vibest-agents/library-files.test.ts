import { folderKey, type LibrarySort } from "@vibest/state/library"
import type { exec } from "herdr"
import { describe, expect, it, vi } from "vitest"

import { LibraryFiles } from "./library-files.ts"

const BY_NAME: LibrarySort = { column: "name", descending: false }

const shots = Array.from({ length: 30_000 }, (_, n) => `f 10 ${1000 + n} artifacts/shots/${n}.png`)

const listings = new Map([
  ["-maxdepth 0", ["f 20 12 notes.md", "d 0 15 artifacts", "d 0 11 memory"]],
  ["", shots.slice(-5)],
  ["artifacts", ["d 0 16 artifacts/shots", "f 30 14 artifacts/plan.md"]],
  ["artifacts/shots", shots],
])

const projectFolder = () => {
  const work = { commands: 0, lines: 0 }

  const run: typeof exec = async (_command, args = []) => {
    const [depth = "", ...paths] = args.slice(4)
    const everything = [...listings.values()].flat()
    const found = listings.get(paths.length === 1 ? paths[0]! : depth) ?? everything
    work.commands++
    work.lines += found.length

    return { code: 0, stdout: found.join("\n"), stderr: "" }
  }

  return { files: new LibraryFiles(run, { directory: "/store", on: null }, BY_NAME), work }
}

const names = (files: LibraryFiles, count = 10) => files.rows.slice(0, count).map((entry) => entry.path)
const open = (...paths: string[]) => new Set(["ses_1", ...paths.map(folderKey)])

describe("the Library of a project folder with 30,000 files", () => {
  it("shows the newest files and the top folders without taking in the other files", async () => {
    const { files, work } = projectFolder()

    await Promise.all([files.readRecent(), files.follow(open())?.()])

    expect(files.recent.map((entry) => entry.path)).toEqual(
      [29_999, 29_998, 29_997, 29_996, 29_995].map((n) => `artifacts/shots/${n}.png`),
    )
    expect(names(files)).toEqual(["artifacts", "memory", "notes.md"])
    expect(work.lines).toBe(8)
  })

  it("reads a folder when it is opened, and only then", async () => {
    const { files, work } = projectFolder()

    await files.follow(open())?.()
    await files.follow(open("artifacts"))?.()
    expect(names(files)).toEqual(["artifacts", "artifacts/shots", "artifacts/plan.md", "memory", "notes.md"])
    await files.follow(open())?.()
    expect(names(files)).toEqual(["artifacts", "memory", "notes.md"])
    await files.follow(open("artifacts"))?.()
    expect(names(files, 3)).toEqual(["artifacts", "artifacts/shots", "artifacts/plan.md"])
    expect(work).toEqual({ commands: 2, lines: 5 })
  })

  it("does nothing at a render that opens no folder, however many files are open", async () => {
    const { files, work } = projectFolder()

    await files.follow(open("artifacts", "artifacts/shots"))?.()
    expect(files.rows).toHaveLength(30_005)
    const { rows } = files
    const { commands } = work
    const sort = vi.spyOn(Array.prototype, "sort")

    expect(files.follow(open("artifacts", "artifacts/shots"))).toBeNull()
    expect(sort).not.toHaveBeenCalled()
    expect(files.rows).toBe(rows)
    expect(work.commands).toBe(commands)
    sort.mockRestore()
  })

  it("keeps the selection on its row when folders open and columns sort, and within the list", async () => {
    const { files } = projectFolder()
    const selected = () => files.rows[files.selected]?.path

    await files.follow(open())?.()
    expect(selected()).toBe("artifacts")
    files.select(files.selected - 1)
    expect(selected()).toBe("artifacts")
    files.select(files.selected + 1)
    expect(selected()).toBe("memory")
    await files.follow(open("artifacts"))?.()
    expect(selected()).toBe("memory")
    files.sortBy({ column: "name", descending: true })
    expect(selected()).toBe("memory")
    files.select(100)
    expect(selected()).toBe(files.rows.at(-1)?.path)
  })

  it("sorts what it has read when a column is clicked", async () => {
    const { files, work } = projectFolder()

    await files.follow(open("artifacts"))?.()
    const { commands } = work
    files.sortBy({ column: "modified", descending: true })

    expect(names(files)).toEqual(["artifacts", "artifacts/shots", "artifacts/plan.md", "memory", "notes.md"])
    files.sortBy({ column: "name", descending: true })
    expect(names(files, 2)).toEqual(["memory", "artifacts"])
    expect(work.commands).toBe(commands)
  })
})
