import fs from "node:fs"
import path from "node:path"

import { Effect } from "effect"
import { describe, expect, it } from "vitest"

import { McpStdio } from "../src/stdio.ts"
import { withoutSecrets, withTempDirAsync } from "./support.ts"

describe("an MCP server's stderr when it exits", () => {
  it("keeps the cause at its start and the whole stderr in the saved file", async () => {
    await withTempDirAsync("vibest-mcp-stderr-", async (dir) => {
      const script = path.join(dir, "crash.mjs")
      const stderr = `CAUSE: missing module\n${"noise line\n".repeat(400)}last words`
      fs.writeFileSync(script, `process.stderr.write(${JSON.stringify(stderr)}, () => process.exit(3))\n`)
      const saved: Array<string> = []

      const message = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const transport = yield* McpStdio.make({
              server: "crash",
              command: process.execPath,
              args: [script],
              cwd: dir,
              environment: {},
              saveStderr: (text) =>
                Effect.sync(() => {
                  saved.push(text)

                  return { file: "/saved/crash_stderr.txt", failure: undefined }
                }),
            })

            const failed = new Promise<string>((resolve) => {
              transport.onerror = (error) => resolve(error.message)
            })

            yield* Effect.promise(() => transport.start())

            return yield* Effect.promise(() => failed)
          }),
        ).pipe(Effect.provide(withoutSecrets)),
      )

      expect(message.startsWith("MCP server process exited with code 3: CAUSE: missing module")).toBe(true)
      expect(message).toContain("all of it is saved to /saved/crash_stderr.txt")
      expect(saved).toEqual([stderr])
    })
  })
})
