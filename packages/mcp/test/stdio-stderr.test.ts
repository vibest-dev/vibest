import fs from "node:fs"
import path from "node:path"

import { Effect } from "effect"
import { describe, expect, it } from "vitest"

import { McpStdio } from "../src/stdio.ts"
import { withoutSecrets, withTempDirAsync } from "./support.ts"

const exitMessage = (dir: string, stderr: string) => {
  const script = path.join(dir, "crash.mjs")
  fs.writeFileSync(script, `process.stderr.write(${JSON.stringify(stderr)}, () => process.exit(3))\n`)

  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const transport = yield* McpStdio.make({
          server: "crash",
          command: process.execPath,
          args: [script],
          cwd: dir,
          environment: {},
        })

        const failed = new Promise<string>((resolve) => {
          transport.onerror = (error) => resolve(error.message)
        })

        yield* Effect.promise(() => transport.start())

        return yield* Effect.promise(() => failed)
      }),
    ).pipe(Effect.provide(withoutSecrets)),
  )
}

describe("an MCP server's stderr when it exits", () => {
  it("is kept whole, a cause in its middle included", async () => {
    await withTempDirAsync("vibest-mcp-stderr-", async (dir) => {
      const stderr = `${"noise line\n".repeat(40_000)}CAUSE: missing module\n${"noise line\n".repeat(40_000)}last words`

      expect(await exitMessage(dir, stderr)).toBe(`MCP server process exited with code 3: ${stderr}`)
    })
  })

  it("past a mebibyte keeps its start whole, never splits a character, and says how much was not kept", async () => {
    await withTempDirAsync("vibest-mcp-stderr-", async (dir) => {
      const stderr = `CAUSE first\n${"👋🏽".repeat(300_000)}`
      const message = await exitMessage(dir, stderr)

      expect(message.startsWith("MCP server process exited with code 3: CAUSE first\n👋🏽")).toBe(true)
      expect(message).toMatch(/\n\[the first \d+ characters of its stderr; \d+ more were not kept\]$/)
      expect(message.isWellFormed()).toBe(true)
      expect(message.replace(/\n\[the first[^\]]*\]$/, "").endsWith("👋🏽")).toBe(true)
    })
  })
})
