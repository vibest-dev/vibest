import { assert, describe, it } from "@effect/vitest"
import { ByteSize, Effect, FileSystem, Stream } from "effect"

import { claudeTranscript, claudeTranscriptPath } from "../src/claude-transcript.ts"
import { fileSteps, fileTranscript } from "../src/transcript-file.ts"

const source = { userHome: "/home/u", directory: "/work/repo", harnessSessionId: "c0ffee" }

const LINE = "x".repeat(10_000)

const CHUNK = 65_536

const history = Array.from({ length: 900 }, (_, i) =>
  JSON.stringify({
    uuid: `r${i}`,
    parentUuid: i === 0 ? null : `r${i - 1}`,
    type: i % 2 === 0 ? "user" : "assistant",
    message: { content: [{ type: "text", text: `${i} ${LINE}` }] },
  }),
)

const bytes = new TextEncoder().encode(`${history.join("\n")}\n{"uuid":"half a line`)

const disk = FileSystem.makeNoop({
  stream: (path, options) => {
    assert.strictEqual(path, claudeTranscriptPath(source))
    const from = ByteSize.toNumberUnsafe(ByteSize.fromInputUnsafe(options?.offset ?? 0))

    return Stream.fromIterable(
      Array.from({ length: Math.ceil((bytes.length - from) / CHUNK) }, (_, n) =>
        bytes.subarray(from + n * CHUNK, Math.min(bytes.length, from + (n + 1) * CHUNK)),
      ),
    )
  },
})

describe("a conversation read in steps", () => {
  it.effect("has the messages of the conversation read at once, from its start and from a place", () =>
    Effect.gen(function* () {
      const whole = yield* fileTranscript(disk, claudeTranscriptPath, claudeTranscript)(source, 0)
      const steps = fileSteps(disk, claudeTranscriptPath, claudeTranscript)
      const read = yield* Stream.runCollect(steps(source, 0))

      assert.lengthOf(read, 3)
      assert.deepStrictEqual(read.flat(), whole)

      const at = Number(whole[500]!.id.split(":")[1])
      const rest = yield* Stream.runCollect(steps(source, at))
      assert.deepStrictEqual(rest.flat(), whole.slice(500))
    }),
  )
})
