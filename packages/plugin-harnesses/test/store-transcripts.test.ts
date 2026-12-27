import { assert, describe, it } from "@effect/vitest"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { Transcript as T } from "@vibest/schema/transcript"
import type { Schema } from "effect"
import { Effect, Layer, Predicate } from "effect"
import { Hex } from "effect/encoding"
import { SqlClient } from "effect/sql"

import { grokReader } from "../src/grok-transcript.ts"
import { opencodeReader } from "../src/opencode-transcript.ts"
import { conversation, readBack, readFrom } from "./shown.ts"

const TIME = Date.parse("2026-12-23T10:00:00.000Z")

const source = { userHome: "/home/u", directory: "/work/repo", harnessSessionId: "c1" }

const opened = (sql: SqlClient.SqlClient) => () => Layer.succeed(SqlClient.SqlClient, sql)

type Value = string | number | Uint8Array | Fields

type Fields = ReadonlyArray<readonly [field: number, value: Value]>

const varint = (value: number): ReadonlyArray<number> =>
  value < 0x80 ? [value] : [(value % 0x80) + 0x80, ...varint(Math.floor(value / 0x80))]

const bytesOf = (value: Exclude<Value, number>) =>
  Predicate.isString(value) ? new TextEncoder().encode(value) : value instanceof Uint8Array ? value : encoded(value)

const encoded = (fields: Fields): Uint8Array =>
  Uint8Array.from(
    fields.flatMap(([field, value]) => {
      if (Predicate.isNumber(value)) return [...varint(field * 8), ...varint(value)]
      const bytes = bytesOf(value)

      return [...varint(field * 8 + 2), ...varint(bytes.length), ...bytes]
    }),
  )

const blobId = (n: number) => new Uint8Array(32).fill(n)

const linearRoot = (header: Schema.JsonObject) => {
  const json = new TextEncoder().encode(JSON.stringify(header))
  const root = new Uint8Array(4 + json.length)
  new DataView(root.buffer).setUint32(0, json.length, true)
  root.set(json, 4)

  return root
}

describe("conversations read from a harness's database", () => {
  it.effect(
    "OpenCode: messages with their parts, a tool's result, a patch as the files it changed, a command the person ran, a compaction, only what came since a place, and neither what the person took back nor an error of the provider",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`CREATE TABLE session_message (id TEXT PRIMARY KEY, session_id TEXT, type TEXT, seq INTEGER, time_created INTEGER, data TEXT)`
        yield* sql`CREATE TABLE session_part (message_id TEXT, session_id TEXT, ordinal INTEGER, type TEXT, data TEXT)`
        yield* sql`CREATE TABLE session_v2 (id TEXT PRIMARY KEY, revert TEXT)`
        yield* sql`CREATE TABLE blob (hash TEXT PRIMARY KEY, data BLOB)`
        yield* sql`CREATE TABLE event_sequence (aggregate_id TEXT PRIMARY KEY, seq INTEGER)`
        yield* sql`INSERT INTO event_sequence VALUES ('ses_c1', 5), ('ses_c2', 2)`
        yield* sql`INSERT INTO session_v2 VALUES ('ses_c1', NULL)`
        yield* sql`INSERT INTO blob VALUES ('h1', ${new TextEncoder().encode("leaf")})`

        const message = (seq: number, type: string, data: Schema.Json, session = "ses_c1") =>
          sql`INSERT INTO session_message VALUES (${`msg_${session}_${seq}`}, ${session}, ${type}, ${seq}, ${TIME}, ${JSON.stringify(data)})`

        const part = (seq: number, ordinal: number, type: string, data: Schema.Json) =>
          sql`INSERT INTO session_part VALUES (${`msg_ses_c1_${seq}`}, 'ses_c1', ${ordinal}, ${type}, ${JSON.stringify(data)})`

        yield* message(1, "user", {
          text: "Fix the failing test",
          files: [
            { data: "aGk=", mime: "image/png", source: { type: "inline" } },
            { uri: "media:h1", mime: "image/png", name: "leaf.png" },
          ],
        })
        yield* message(2, "user", { text: "Another conversation" }, "ses_c2")
        yield* message(3, "assistant", {
          content: [],
          error: { type: "provider.rate-limit", message: "You reached the limit of your plan." },
        })
        yield* part(3, 1, "tool", {
          id: "t1",
          name: "shell",
          state: {
            status: "completed",
            input: { command: "pnpm test" },
            content: [{ type: "text", text: "1 failed" }],
            metadata: { exit: 1 },
          },
          time: { created: TIME + 1, completed: TIME + 2 },
        })
        yield* part(3, 0, "reasoning", { text: "Run it first." })
        yield* part(3, 2, "tool", {
          id: "t2",
          name: "patch",
          state: {
            status: "completed",
            input: { patchText: "*** Update File: src/sum.ts\n…\n*** Add File: README.md\n…" },
            content: [{ type: "text", text: "Success" }],
            metadata: {
              files: [
                { file: "src/sum.ts", patch: "@@ -1 +1,2 @@\n-a\n+b\n+c\n", status: "modified" },
                { file: "README.md", patch: "@@ -0,0 +1 @@\n+a\n", status: "added" },
              ],
            },
          },
        })
        yield* part(3, 3, "tool", {
          id: "t3",
          name: "read",
          state: { status: "error", input: { path: "missing.ts" }, error: { type: "unknown", message: "not found" } },
        })
        yield* part(3, 4, "tool", {
          id: "t4",
          name: "write",
          state: {
            status: "completed",
            input: { path: "src/new.ts", content: "a\nb\n" },
            content: [{ type: "text", text: "Created file successfully: src/new.ts" }],
          },
        })
        yield* part(3, 5, "tool", {
          id: "t5",
          name: "write",
          state: {
            status: "completed",
            input: { path: "src/sum.ts", content: "a\n" },
            content: [{ type: "text", text: "Wrote file successfully: src/sum.ts" }],
          },
        })
        yield* part(3, 6, "text", { text: "Fixed." })
        yield* message(4, "shell", { command: "git status", status: "exited", exit: 0, output: { output: "clean" } })
        yield* message(5, "compaction", { status: "completed", summary: "…" })

        const reader = opencodeReader(opened(sql))
        assert.strictEqual(yield* reader.file(source), "/home/u/.local/share/opencode/opencode.db")
        const messages = yield* readFrom(reader, "", "c1", 0)

        assert.deepStrictEqual(conversation(messages), [
          [
            "user",
            ["text:Fix the failing test", "file:image/png:data:image/png;base64,aGk=", "file:image/png:media:h1"],
          ],
          [
            "assistant",
            [
              "reasoning:",
              "tool:shell:output-error:failed:pnpm test",
              "tool:patch:output-available::2 files",
              "edit:src/sum.ts:+2-1",
              "edit:README.md:+1-0",
              "tool:read:output-error:failed:missing.ts",
              "tool:write:output-available::src/new.ts",
              "edit:src/new.ts:+2-0",
              "tool:write:output-available::src/sum.ts",
              "edit:src/sum.ts:",
              "text:Fixed.",
            ],
          ],
          ["user", ["text:!git status", "tool:shell:output-available::git status"]],
          ["assistant", ["notice:compacted:The conversation was compacted"]],
        ])
        assert.deepStrictEqual(messages[0]!.metadata, { harness: "opencode", time: TIME })
        assert.deepStrictEqual(yield* readFrom(reader, "", "c1", 3), messages.slice(1))
        assert.strictEqual(yield* reader.version("", "c1"), 5)
        assert.deepInclude(messages[0]!.parts[2], { providerMetadata: { vibest: { ref: "c1:1.1", size: 4 } } })
        assert.strictEqual(new TextDecoder().decode(yield* reader.attachment!("", "media:h1")), "leaf")

        yield* Effect.forEach(
          Array.from({ length: 200 }, (_, n) => n + 10),
          (seq) => message(seq, "user", { text: `Message ${seq}` }),
        )
        const long = yield* readFrom(reader, "", "c1", 0)
        const back = yield* readBack(reader, "c1")
        assert.deepStrictEqual(
          back.map((stretch) => stretch.messages.length),
          [64, 192, long.length],
        )

        for (const { from, messages: read } of back) {
          assert.deepStrictEqual(read, long.slice(-read.length))
          assert.isAtMost(from, Number(read[0]!.id.slice("c1:".length)))
        }

        yield* sql`DELETE FROM session_message WHERE seq >= 10`
        yield* sql`UPDATE session_v2 SET revert = ${JSON.stringify({ messageID: "msg_ses_c1_3" })}`
        assert.deepStrictEqual(yield* readFrom(reader, "", "c1", 0), messages.slice(0, 1))
        assert.deepStrictEqual(yield* readFrom(reader, "", "c1", 3), [])
      }).pipe(Effect.provide(memorySqlOnly)),
  )

  it.effect("Grok: a question recorded beside its turn's steps is shown in that turn", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`CREATE TABLE ItemTable (key TEXT UNIQUE, value BLOB)`
      yield* sql`CREATE TABLE cursorDiskKV (key TEXT UNIQUE, value BLOB)`

      const options = [
        { id: "red", label: "Red" },
        { id: "blue", label: "Blue" },
      ]

      const args = { questions: [{ id: "color", prompt: "Which color?", options }] }
      const ofTool = { toolName: "AskQuestion" }

      const user = (requestId?: string) => ({
        content: [{ type: "text", text: "Ask me" }],
        providerOptions: { cursor: { ...(requestId !== undefined && { requestId }) } },
      })

      const asked = (toolCallId: string, result: string, outputDigest?: Schema.Json) => [
        { content: [{ type: "tool-call", ...ofTool, toolCallId, args }] },
        {
          content: [{ type: "tool-result", ...ofTool, toolCallId, result }],
          providerOptions: {
            cursor: {
              highLevelToolCallResult: {
                isError: outputDigest === undefined,
                ...(outputDigest !== undefined && { outputDigest }),
              },
            },
          },
        },
      ]

      const chose = (answer: Schema.JsonObject) => ({ success: { answers: [{ questionId: "color", ...answer }] } })

      const records = [
        user(),
        ...asked("unlinked", "Selected red", chose({ selectedOptionIds: ["red"] })),
        user("r1"),
        ...asked("stepped", "Selected red", chose({ selectedOptionIds: ["red"] })),
        ...asked("beside", "Selected red", chose({ selectedOptionIds: ["red"] })),
        user("r2"),
        ...asked("unseen", "Wrote green", chose({ selectedOptionIds: [], words: "green" })),
        ...asked("cut", "Interrupted"),
      ]

      const option = (id: string, label: string): Fields => [
        [1, id],
        [2, label],
      ]

      const question: Fields = [
        [1, "color"],
        [2, "Which color?"],
        [3, option("red", "Red")],
        [3, option("blue", "Blue")],
      ]

      const answer: Fields = [
        [1, "color"],
        [2, "blue"],
      ]

      const call: Fields = [
        [
          23,
          [
            [1, [[2, question]]],
            [2, [[1, [[1, answer]]]]],
          ],
        ],
        [57, "stepped"],
      ]

      const first = records.length
      const turn = (...fields: Fields): Fields => [[1, [[1, blobId(first)], ...fields]]]

      const blobs: ReadonlyArray<Exclude<Value, number>> = [
        ...records.map((record) => JSON.stringify(record)),
        [[1, "Ask me"]],
        [[1, [[1, "Looking."]]]],
        [[2, call]],
        [[2, [[1, blobId(first)]]]],
        turn([2, blobId(first + 1)], [2, blobId(first + 2)], [3, "r1"]),
        turn([3, "r2"]),
        [
          ...records.map((_, n): readonly [number, Value] => [1, blobId(n)]),
          [8, blobId(first + 3)],
          [8, blobId(first + 4)],
          [8, blobId(first + 5)],
        ],
      ]

      yield* Effect.forEach(
        blobs,
        (value, n) =>
          sql`INSERT INTO cursorDiskKV VALUES (${`agentKv:blob:${Hex.encode(blobId(n))}`}, ${bytesOf(value)})`,
      )
      yield* sql`INSERT INTO ItemTable VALUES ('agentHost:sessionManifest', ${JSON.stringify({ manifestVersion: 1, latestRootBlobIdHex: Hex.encode(blobId(blobs.length - 1)) })})`

      const shown = (chosen: string) =>
        `tool:AskQuestion:output-available:${JSON.stringify({ answers: [{ question: "Which color?", chosen: [chosen] }] })}:Question`

      assert.deepStrictEqual(conversation(yield* readFrom(grokReader(opened(sql)), "", "c1", 0)), [
        ["user", ["text:!Ask me", "tool:Shell:input-available::Ask me"]],
        ["user", ["text:Ask me"]],
        ["assistant", ["text:Looking.", shown("Blue"), shown("Red")]],
        ["user", ["text:Ask me"]],
        [
          "assistant",
          [
            `tool:AskQuestion:output-available:${JSON.stringify("Wrote green")}:Question`,
            "tool:AskQuestion:output-error:Interrupted:Question",
          ],
        ],
      ])
    }).pipe(Effect.provide(memorySqlOnly)),
  )

  it.effect(
    "Grok: turns with their steps, tool results, an edit's lines, a command the person ran, a compaction, and only what came since a place, from both kinds of session file",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`CREATE TABLE ItemTable (key TEXT UNIQUE, value BLOB)`
        yield* sql`CREATE TABLE cursorDiskKV (key TEXT UNIQUE, value BLOB)`

        const blob = (n: number, value: Uint8Array) =>
          sql`INSERT INTO cursorDiskKV VALUES (${`agentKv:blob:${Hex.encode(blobId(n))}`}, ${value})`

        const manifest = (manifestVersion: number, root: number) =>
          sql`INSERT OR REPLACE INTO ItemTable VALUES ('agentHost:sessionManifest', ${JSON.stringify({ manifestVersion, latestRootBlobIdHex: Hex.encode(blobId(root)) })})`

        const tool = (id: string, field: number, input: Fields, result: Fields): Fields => [
          [
            2,
            [
              [
                field,
                [
                  [1, input],
                  [2, result],
                ],
              ],
              [57, id],
              [59, TIME],
            ],
          ],
        ]

        const option = (id: string, label: string): Fields => [
          [1, id],
          [2, label],
        ]

        const answer = (id: string, ...given: Fields): Fields => [[1, id], ...given]

        const path = "/work/repo/src/sum.ts"

        const blobs: ReadonlyArray<Fields> = [
          [
            [1, "Fix the failing test"],
            [
              3,
              [
                [
                  1,
                  [
                    [7, "image/png"],
                    [8, "hi"],
                  ],
                ],
              ],
            ],
            [25, TIME],
          ],
          [[3, [[1, "Run it first."]]]],
          [[1, [[1, "I'll run the tests."]]]],
          tool(
            "t1",
            1,
            [
              [1, "pnpm test"],
              [15, "Run the tests"],
            ],
            [
              [
                2,
                [
                  [3, 1],
                  [9, "1 failed"],
                ],
              ],
            ],
          ),
          tool(
            "t2",
            12,
            [[1, path]],
            [
              [
                1,
                [
                  [1, path],
                  [5, "@@ -1 +1,2 @@\n-a\n+b\n+c\n"],
                ],
              ],
            ],
          ),
          tool("t3", 8, [[1, "/work/repo/missing.ts"]], [[2, [[1, "not found"]]]]),
          [[1, "git status"]],
          [
            [1, "clean"],
            [3, 0],
          ],
          [[18, blobId(20)]],
          [[1, [[1, "Done."]]]],
          [
            [
              1,
              [
                [1, blobId(0)],
                [2, blobId(1)],
                [2, blobId(2)],
                [2, blobId(3)],
                [2, blobId(4)],
                [2, blobId(5)],
                [2, blobId(14)],
                [1001, Uint8Array.of(6)],
              ],
            ],
          ],
          [
            [
              2,
              [
                [1, blobId(6)],
                [2, blobId(7)],
              ],
            ],
          ],
          [
            [
              1,
              [
                [1, blobId(8)],
                [2, blobId(15)],
                [2, blobId(16)],
                [2, blobId(17)],
                [2, blobId(18)],
                [2, blobId(9)],
              ],
            ],
          ],
          [
            [8, blobId(10)],
            [8, blobId(11)],
            [8, blobId(12)],
          ],
          tool(
            "t4",
            9,
            [],
            [
              [
                1,
                [
                  [
                    1,
                    [
                      [2, "Fix the sum"],
                      [3, 3],
                    ],
                  ],
                  [
                    1,
                    [
                      [2, "Run the tests"],
                      [3, 2],
                    ],
                  ],
                ],
              ],
            ],
          ),
          tool("t5", 8, [[1, path]], [[1, [[1, "a file"]]]]),
          tool("t6", 13, [[1, "/work/repo"]], [[1, []]]),
          tool(
            "t7",
            8,
            [[1, "/work/repo/logo.png"]],
            [
              [
                1,
                [
                  [7, "/work/repo/logo.png"],
                  [9, blobId(23)],
                ],
              ],
            ],
          ),
          tool(
            "t8",
            23,
            [
              [
                2,
                [
                  [1, "wait"],
                  [2, "Which wait?"],
                  [3, option("w0", "10 seconds")],
                  [3, option("w1", "25 seconds")],
                ],
              ],
              [
                2,
                [
                  [1, "tell"],
                  [2, "Whom do we tell?"],
                  [3, option("t0", "The shop")],
                  [3, option("t1", "The warehouse")],
                ],
              ],
            ],
            [
              [
                1,
                [
                  [1, answer("wait", [3, "40 seconds"])],
                  [1, answer("tell", [2, "t0"], [2, "t1"])],
                ],
              ],
            ],
          ),
        ]

        yield* Effect.forEach(blobs, (fields, n) => blob(n, encoded(fields)))
        yield* blob(20, new TextEncoder().encode("A long message"))
        yield* blob(23, new TextEncoder().encode("hi"))
        yield* blob(21, linearRoot({ version: 1, turns: [0, 2], lastTurn: Hex.encode(blobId(12)) }))
        yield* sql`INSERT INTO cursorDiskKV VALUES ('agentHost:turns:000000000000', ${blobId(10)}), ('agentHost:turns:000000000001', ${blobId(11)})`

        const picture = `agentKv:blob:${Hex.encode(blobId(23))}`
        const reader = grokReader(opened(sql))
        assert.strictEqual(yield* reader.file(source), "/home/u/.grok/agent-host/sessions/c1/session.sqlite")
        const read = (from: number) => readFrom(reader, "", "c1", from)
        assert.deepStrictEqual(yield* read(0), [], "a session before its first message")
        assert.isUndefined(yield* reader.version("", "c1"))

        yield* manifest(2, 21)
        const messages = yield* read(0)
        assert.strictEqual(yield* reader.version("", "c1"), Hex.encode(blobId(21)))

        const todos = JSON.stringify({
          todos: [
            { content: "Fix the sum", status: "completed" },
            { content: "Run the tests", status: "in_progress" },
          ],
        })

        const answers = JSON.stringify({
          answers: [
            { question: "Which wait?", chosen: [], freeformText: "40 seconds" },
            { question: "Whom do we tell?", chosen: ["The shop", "The warehouse"] },
          ],
        })

        assert.deepStrictEqual(conversation(messages), [
          ["user", ["text:Fix the failing test", "file:image/png:data:image/png;base64,aGk="]],
          [
            "assistant",
            [
              "reasoning:",
              "text:I'll run the tests.",
              "tool:Shell:output-error:failed:Run the tests",
              `tool:Edit:output-available::${path}`,
              `edit:${path}:+2-1`,
              "tool:Read:output-error:failed:/work/repo/missing.ts",
              `tool:UpdateTodos:output-available:${todos}:To-dos · Run the tests · 2 of 2`,
              "notice:compacted:The conversation was compacted",
            ],
          ],
          ["user", ["text:!git status", "tool:Shell:output-available::git status"]],
          ["user", ["text:A long message"]],
          [
            "assistant",
            [
              `tool:Read:output-available::${path}`,
              "tool:Ls:output-available::/work/repo",
              "tool:Read:output-available::/work/repo/logo.png",
              `file:image/png:${picture}`,
              `tool:AskQuestion:output-available:${answers}:Question`,
              "text:Done.",
            ],
          ],
        ])
        assert.deepStrictEqual(messages[0]!.metadata, { harness: "grok", time: TIME })
        assert.deepInclude(messages.at(-1)!.parts[3], {
          providerMetadata: { vibest: { ref: "c1:2000003.file0", size: 2 } },
        })
        assert.strictEqual(new TextDecoder().decode(yield* reader.attachment!("", picture)), "hi")
        assert.deepInclude(messages.at(-1)!.parts.at(-2), {
          input: {
            questions: [
              {
                id: "wait",
                prompt: "Which wait?",
                options: [
                  { id: "w0", label: "10 seconds" },
                  { id: "w1", label: "25 seconds" },
                ],
              },
              {
                id: "tell",
                prompt: "Whom do we tell?",
                options: [
                  { id: "t0", label: "The shop" },
                  { id: "t1", label: "The warehouse" },
                ],
              },
            ],
          },
        })
        const question = messages.at(-1)!.parts.at(-2)!
        assert.deepStrictEqual(T.summary(question), question)
        assert.deepStrictEqual(yield* read(2_000_001), messages.slice(-1))

        yield* manifest(1, 13)
        assert.deepStrictEqual(yield* read(0), messages)

        const pending = { type: "tool-call", toolCallId: "t8", toolName: "Write", args: { path } }
        yield* blob(
          24,
          encoded([
            [4, JSON.stringify({ role: "assistant", content: [pending] })],
            [8, blobId(10)],
            [8, blobId(11)],
            [8, blobId(12)],
          ]),
        )
        yield* manifest(1, 24)
        const running = yield* read(0)
        assert.deepStrictEqual(running.slice(0, -1), messages.slice(0, -1))
        assert.deepStrictEqual(conversation(running).at(-1), [
          "assistant",
          [...conversation(messages).at(-1)![1]!, `tool:Edit:input-available::${path}`],
        ])

        yield* blob(
          25,
          encoded([
            ...Array.from({ length: 30 }, (): readonly [number, Value] => [8, blobId(10)]),
            [4, JSON.stringify({ role: "assistant", content: [pending] })],
            [8, blobId(12)],
          ]),
        )
        yield* manifest(1, 25)
        const long = yield* read(0)
        const back = yield* readBack(reader, "c1")
        assert.deepStrictEqual(
          back.map((stretch) => stretch.from),
          [23_000_000, 7_000_000, 0],
        )

        for (const { messages: some } of back) assert.deepStrictEqual(some, long.slice(-some.length))

        yield* manifest(9, 13)
        assert.deepStrictEqual(conversation(yield* read(0)), [
          ["assistant", ["notice:unsupported:Vibest cannot read this grok conversation"]],
        ])
      }).pipe(Effect.provide(memorySqlOnly)),
  )
})
