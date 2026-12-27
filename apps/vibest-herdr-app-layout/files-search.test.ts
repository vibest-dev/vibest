import childProcess from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { afterAll, expect, it } from "vitest"

import { type Run, searchContents } from "./src/shared/git-search.ts"

const run: Run = async (command, args, options) => {
  const ran = childProcess.spawnSync(command, args, { cwd: options.cwd, encoding: "utf8" })

  return { code: ran.status ?? 1, stdout: ran.stdout, stderr: ran.stderr }
}

const made: string[] = []

const folder = (git: boolean): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "files-search-"))
  made.push(dir)

  if (git) childProcess.execFileSync("git", ["init", "-q"], { cwd: dir })

  fs.writeFileSync(path.join(dir, "notes.md"), "one\na; b\ntwo\n{} c\nthree\n")

  return dir
}

afterAll(() => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true })
})

it("finds words that find would read as its own, with Git, without it and in the Library", async () => {
  for (const [dir, roots] of [
    [folder(true), undefined],
    [folder(false), undefined],
    [folder(false), ["notes.md"]],
  ] as const)
    for (const [words, line] of [
      [";", 2],
      ["{}", 4],
    ] as const) {
      const { hits } = await searchContents(run, dir, null, words, roots)

      expect(hits.map((hit) => [hit.path, hit.line, hit.match])).toEqual([["notes.md", line, words]])
    }
})
