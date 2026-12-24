import { assert, describe, it } from "@effect/vitest"
import { fileInfo } from "@vibest/core/fakes/files"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import type { Harness } from "@vibest/plugin/builtin"
import type { Transcript as T } from "@vibest/schema/transcript"
import { ByteSize, ConfigProvider, Effect, FileSystem, Layer, type Schema, Stream } from "effect"
import { SqlClient } from "effect/sql"

import { agyTranscript, agyTranscriptPath } from "../src/agy-transcript.ts"
import { claudeTranscript, claudeTranscriptPath } from "../src/claude-transcript.ts"
import { SqliteFile } from "../src/sqlite-file.ts"
import { fileTranscript } from "../src/transcript-file.ts"
import { transcriptRecords } from "../src/transcript-records.ts"

const source = { userHome: "/home/u", directory: "/work/repo", harnessSessionId: "c0ffee" }

const LONG = "x".repeat(10_000)

const CHUNK = 65_536

const claudeLine = (uuid: string, parentUuid: string | null, type: "user" | "assistant", content: Schema.Json) =>
  JSON.stringify({ uuid, parentUuid, type, message: { content }, toolUseResult: { printed: "x" } })

const inTurn = (i: number) => (i % 2 === 0 ? "user" : "assistant")

const talk = (from: number, before: string, said: string, typeOf: (i: number) => "user" | "assistant") =>
  Array.from({ length: 300 }, (_, i) =>
    claudeLine(`r${from + i}`, i === 0 ? before : `r${from + i - 1}`, typeOf(i), [
      { type: "text", text: `${said} ${from + i} ${LONG}` },
    ]),
  )

const claudeRecord = [
  claudeLine("first", null, "user", "Where is the bug?"),
  ...talk(1, "first", "kept", inTurn),
  ...talk(301, "r300", "taken back", inTurn),
  claudeLine("call", "r300", "assistant", [
    { type: "tool_use", id: "t1", name: "Bash", input: { command: "git push", description: LONG } },
  ]),
  ...talk(601, "call", "kept", () => "assistant"),
  claudeLine("result", "r900", "user", [
    { type: "tool_result", tool_use_id: "t1", is_error: true, content: `fatal: no upstream ${LONG}` },
  ]),
]

const agyRecord = [
  { type: "USER_INPUT", content: "Fix it" },
  { type: "PLANNER_RESPONSE", thinking: LONG, tool_calls: [{ name: "run_command", args: { CommandLine: "make" } }] },
  { type: "GENERIC", content: LONG },
  { type: "SYSTEM_MESSAGE", content: LONG },
  { type: "PLANNER_RESPONSE", content: "Done" },
].map((step) => JSON.stringify(step))

const files = new Map(
  [[claudeTranscriptPath(source), claudeRecord] as const, [agyTranscriptPath(source), agyRecord] as const].map(
    ([path, lines]) => [path, new TextEncoder().encode(`${lines.join("\n")}\n{"uuid":"half a line`)],
  ),
)

const written = { size: 1 }

const disk = FileSystem.makeNoop({
  stream: (path, options) => {
    const bytes = files.get(path)!
    const from = Number(options?.offset)

    return Stream.fromIterable(
      Array.from({ length: Math.ceil((bytes.length - from) / CHUNK) }, (_, n) =>
        bytes.subarray(from + n * CHUNK, Math.min(bytes.length, from + (n + 1) * CHUNK)),
      ),
    )
  },
  stat: () => Effect.sync(() => ({ ...fileInfo(written.size), size: ByteSize.bytes(written.size) })),
})

const wordsOf = (messages: ReadonlyArray<T.Message>) =>
  messages.map(({ id, role, parts }) => [
    id,
    role,
    parts.flatMap((part) => {
      if (part.type === "text") return [part.text]

      if (part.type !== "dynamic-tool") return []

      return [part.callProviderMetadata.vibest.title, ...(part.state === "output-error" ? [part.errorText] : [])]
    }),
  ])

const recordsWith = (sql: SqlClient.SqlClient) =>
  transcriptRecords.pipe(
    Effect.provideService(FileSystem.FileSystem, disk),
    Effect.provideService(SqliteFile.Service, () => Layer.succeed(SqlClient.SqlClient, sql)),
  )

const provided = Effect.provide([memorySqlOnly, ConfigProvider.layer(ConfigProvider.fromUnknown({}))])

describe("a record read for the search", () => {
  it.live(
    "in steps it has the words of the conversation read at once: a rewind, an error and an answer that begin in an earlier step included",
    () =>
      Effect.gen(function* () {
        const records = yield* recordsWith(yield* SqlClient.SqlClient)

        const both = (harness: string, path: (from: Harness.TranscriptSource) => string, decode: T.Decode, from = 0) =>
          Effect.all([records.get(harness)!.said(source, from), fileTranscript(disk, path, decode)(source, from)])

        const [said, whole] = yield* both("claude", claudeTranscriptPath, claudeTranscript)
        assert.deepStrictEqual(wordsOf(said), wordsOf(whole))
        const words = JSON.stringify(wordsOf(said))
        assert.include(words, "fatal: no upstream")
        assert.include(words, "git push")
        assert.notInclude(words, "taken back")

        const place = Number(whole.at(-10)!.id.split(":")[1])
        const [rest, wholeRest] = yield* both("claude", claudeTranscriptPath, claudeTranscript, place)
        assert.deepStrictEqual(wordsOf(rest), wordsOf(wholeRest))
        assert.lengthOf(rest, 10)

        const [agy, wholeAgy] = yield* both("agy", agyTranscriptPath, agyTranscript)
        assert.deepStrictEqual(wordsOf(agy), wordsOf(wholeAgy))
      }).pipe(provided),
  )

  it.effect("the stamp of an OpenCode conversation stays when another one in the same database changes", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`CREATE TABLE session_message (session_id TEXT, seq INTEGER)`
      yield* sql`CREATE TABLE session_v2 (id TEXT, time_updated INTEGER)`
      yield* sql`INSERT INTO session_v2 VALUES ('ses_c0ffee', 1), ('ses_other', 1)`
      const { stamp } = (yield* recordsWith(sql)).get("opencode")!
      const before = yield* stamp(source)

      written.size = 2
      yield* sql`UPDATE session_v2 SET time_updated = 2 WHERE id = 'ses_other'`
      assert.strictEqual(yield* stamp(source), before)

      yield* sql`UPDATE session_v2 SET time_updated = 3 WHERE id = 'ses_c0ffee'`
      assert.notStrictEqual(yield* stamp(source), before)

      yield* sql`DELETE FROM session_v2 WHERE id = 'ses_c0ffee'`
      assert.isUndefined(yield* stamp(source))
    }).pipe(provided),
  )
})
