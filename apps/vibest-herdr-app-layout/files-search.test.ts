import childProcess from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { afterAll, expect, it } from "vitest"

import { type Run, searchContents } from "./src/shared/git-search.ts"

const run: Run = async (command, args, options) => {
  const env = { ...process.env, GIT_CEILING_DIRECTORIES: fs.realpathSync(os.tmpdir()) }
  const ran = childProcess.spawnSync(command, args, { cwd: options.cwd, env, encoding: "utf8" })

  return { code: ran.status ?? 1, stdout: ran.stdout, stderr: ran.stderr }
}

const made: string[] = []

const folder = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "files-search-"))
  made.push(dir)

  fs.writeFileSync(path.join(dir, "notes.md"), "one\na; b\ntwo\n{} c\nthree\ntwo words\n")

  return dir
}

afterAll(() => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true })
})

it("finds words that find would read as its own, without Git and in the Library", async () => {
  for (const roots of [undefined, ["notes.md"]])
    for (const [words, line] of [
      [";", 2],
      ["{}", 4],
      ["two words", 6],
    ] as const) {
      const { hits } = await searchContents(run, folder(), null, words, roots)

      expect(hits.map((hit) => [hit.path, hit.line, hit.match])).toEqual([["notes.md", line, words]])
    }
})
