import { Effect, Stream } from "effect"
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

describe("McpStdio stdout framing", () => {
  it("closes with an error when stdout exceeds 16 MiB without a newline", async () => {
    const chunk = new Uint8Array(1024 * 1024).fill(97)
    const fake = fakeProcesses(() => ({ serve: () => Stream.fromIterable(Array.from({ length: 17 }, () => chunk)) }))

    const errors = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const seen: Array<string> = []

          const transport = yield* McpStdio.make({
            server: "runaway",
            command: "runaway",
            args: [],
            cwd: "/",
            environment: {},
          })

          const closed = new Promise<void>((resolve) => {
            transport.onerror = (error) => seen.push(error.message)
            transport.onclose = () => resolve()
          })

          yield* Effect.promise(() => transport.start())
          yield* Effect.promise(() => closed)

          return seen
        }),
      ).pipe(Effect.provide(withoutSecrets(fake))),
    )

    expect(errors).toEqual(["MCP server runaway wrote more than 16 MiB to stdout without a message boundary"])
  })

  it("ignores an unterminated stdout fragment on EOF instead of reporting a parse error", async () => {
    const fake = fakeProcesses(() => ({ stdout: '{"jsonrpc":"2.0"', stderr: "boom", exitCode: 1 }))

    const errors = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const seen: Array<string> = []

          const transport = yield* McpStdio.make({
            server: "partial",
            command: "partial",
            args: [],
            cwd: "/",
            environment: {},
          })

          const closed = new Promise<void>((resolve) => {
            transport.onerror = (error) => seen.push(error.message)
            transport.onclose = () => resolve()
          })

          yield* Effect.promise(() => transport.start())
          yield* Effect.promise(() => closed)

          return seen
        }),
      ).pipe(Effect.provide(withoutSecrets(fake))),
    )

    expect(errors).toEqual(["MCP server process exited with code 1: boom"])
  })
})
