import type { exec } from "herdr"
import { describe, expect, it } from "vitest"

import { libraryRoots } from "../../shared/file-meta.ts"
import { fileIndex } from "./file-index.ts"

const fakeExec = (stdout: Record<string, string>) => {
  const calls: { command: string; args: readonly string[] }[] = []

  const run: typeof exec = async (command, args = []) => {
    calls.push({ command, args })

    return { code: 0, stdout: stdout[command] ?? "", stderr: "" }
  }

  return { run, calls }
}

describe("fileIndex", () => {
  it("indexes only the Library entries of a project folder, never its session storage", async () => {
    const { run, calls } = fakeExec({ sh: "notes.md\nartifacts/report.md\nmemory/MEMORY.md\n" })
    const index = await fileIndex(run, "/store", null, libraryRoots)

    expect(index).toEqual({ files: ["notes.md", "artifacts/report.md", "memory/MEMORY.md"], more: 0 })
    expect(calls.map((c) => c.command)).toEqual(["sh"])
    expect(calls[0]?.args.slice(3)).toEqual([...libraryRoots])
    expect(calls[0]?.args[1]).toContain('find "$root"')
  })

  it("indexes a repository through git", async () => {
    const { run, calls } = fakeExec({ git: "src/a.ts\0sessions/b.md\0" })

    expect(await fileIndex(run, "/repo", null)).toEqual({ files: ["src/a.ts", "sessions/b.md"], more: 0 })
    expect(calls.map((c) => c.command)).toEqual(["git"])
  })
})
