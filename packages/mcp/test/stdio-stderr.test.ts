import { Effect } from "effect"
import { describe, expect, it } from "vitest"

import { McpStdio } from "../src/stdio.ts"
import { fakeProcesses, withoutSecrets } from "./support.ts"

const exitMessage = (stderr: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const transport = yield* McpStdio.make({
          server: "crash",
          command: "crash",
          args: [],
          cwd: "/",
          environment: {},
        })

        const failed = new Promise<string>((resolve) => {
          transport.onerror = (error) => resolve(error.message)
        })

        yield* Effect.promise(() => transport.start())

        return yield* Effect.promise(() => failed)
      }),
    ).pipe(Effect.provide(withoutSecrets(fakeProcesses(() => ({ stderr, exitCode: 3 }))))),
  )

describe("an MCP server's stderr when it exits", () => {
  it("is kept whole, a cause in its middle included", async () => {
    const stderr = `${"noise line\n".repeat(40_000)}CAUSE: missing module\n${"noise line\n".repeat(40_000)}last words`

    expect(await exitMessage(stderr)).toBe(`MCP server process exited with code 3: ${stderr}`)
  })

  it("past a mebibyte keeps its start whole, never splits a character, and says how much was not kept", async () => {
    const stderr = `CAUSE first\n${"👋🏽".repeat(300_000)}`
    const message = await exitMessage(stderr)

    expect(message.startsWith("MCP server process exited with code 3: CAUSE first\n👋🏽")).toBe(true)
    expect(message).toMatch(/\n\[the first \d+ characters of its stderr; \d+ more were not kept\]$/)
    expect(message.isWellFormed()).toBe(true)
    expect(message.replace(/\n\[the first[^\]]*\]$/, "").endsWith("👋🏽")).toBe(true)
  })
})
