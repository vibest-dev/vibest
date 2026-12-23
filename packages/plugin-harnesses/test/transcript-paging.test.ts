import fs from "node:fs"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
import { PI } from "@vibest/core/fakes/harnesses"
import { Harnesses } from "@vibest/core/harness/registry"
import { InboxStore } from "@vibest/core/inbox/store"
import type { LoadedHarness } from "@vibest/core/plugin/domains"
import { Attachments } from "@vibest/core/session/attachments"
import { SessionStore } from "@vibest/core/session/store"
import { Transcript } from "@vibest/core/session/transcript"
import { Environment } from "@vibest/schema/environment"
import { Harness } from "@vibest/schema/harness"
import { Transcript as T } from "@vibest/schema/transcript"
import { ByteSize, ConfigProvider, Effect, FileSystem, Layer, type Schema, Stream } from "effect"

import { claudeTranscript, claudeTranscriptPath, claudeTranscriptReader } from "../src/claude-transcript.ts"
import { linesOf } from "../src/transcript-file.ts"

const HOME = "/home/u"
const DIRECTORY = "/work/repo"
const CONVERSATION = "c0ffee"
const FILE = claudeTranscriptPath({ userHome: HOME, directory: DIRECTORY, harnessSessionId: CONVERSATION })
const file = { text: "" }
const reads: Array<number> = []

const record = (
  uuid: string,
  parentUuid: string | null,
  type: "user" | "assistant",
  content: Schema.Json,
  toolUseResult?: Schema.Json,
) =>
  `${JSON.stringify({ uuid, parentUuid, type, timestamp: "2026-12-19T10:00:00.000Z", message: { role: type, content }, toolUseResult })}\n`

const history = Array.from(
  { length: 120 },
  (_, i) =>
    record(`u${i}`, i === 0 ? null : `a${i - 1}`, "user", `prompt ${i}`) +
    record(`a${i}`, `u${i}`, "assistant", [{ type: "text", text: `answer ${i}` }]),
).join("")

const call =
  record("u-run", "a119", "user", "run the tests") +
  record("a-run", "u-run", "assistant", [
    { type: "tool_use", id: "toolu_run", name: "Bash", input: { command: "pnpm test", description: "Run the tests" } },
  ])

const result =
  record("r-run", "a-run", "user", [{ type: "tool_result", tool_use_id: "toolu_run", content: "1 passed" }]) +
  record("a-done", "r-run", "assistant", [{ type: "text", text: "All green." }])

const noop = FileSystem.makeNoop({})

const startOf = (options: { readonly offset?: ByteSize.Input | undefined } | undefined) =>
  options?.offset === undefined ? 0 : ByteSize.toNumberUnsafe(ByteSize.fromInputUnsafe(options.offset))

const disk = FileSystem.makeNoop({
  stream: (path, options) => {
    if (path !== FILE) return noop.stream(path)
    reads.push(startOf(options))

    return Stream.make(new TextEncoder().encode(file.text).subarray(startOf(options)))
  },
})

const claude: LoadedHarness = {
  ...PI,
  id: Harness.Id.make("claude"),
  transcript: claudeTranscriptReader(disk),
}

const transcript = Transcript.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      Layer.mock(SessionStore.Service, {
        environmentId: Environment.Id.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
        executionsSince: () => Effect.succeed([]),
        sessionIdentity: () =>
          Effect.succeed({
            id: "ses_a",
            projectId: "prj_a",
            agent: "general",
            directory: DIRECTORY,
            harness: "claude",
            harnessSessionId: CONVERSATION,
            parentSessionId: null,
          }) as never,
      }),
      Layer.mock(InboxStore.Service, {}),
      Layer.mock(Attachments.Service, {}),
      Layer.mock(Harnesses.Service, { all: [claude], find: (id) => (id === "claude" ? claude : undefined) }),
      FileSystem.layerNoop({}),
      ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME })),
    ),
  ),
)

const fixture = fs.readFileSync(path.join(import.meta.dirname, "fixtures/claude-transcript.jsonl"), "utf8").split("\n")

const through = (line: number) => `${fixture.slice(0, line).join("\n")}\n`

const texts = (page: T.Page) =>
  page.messages.flatMap((m) => m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])))

const placeOf = (ref: string | undefined) => Number(ref?.split(":").at(-1))

const toolOf = (message: T.Message | undefined) => message?.parts.find((part) => part.type === "dynamic-tool")

describe("Claude transcript paging", () => {
  it.effect(
    "over a long history: the latest page without a line still being written, older pages back to the first message, and a tool result written later comes back as the one message it completes",
    () =>
      Effect.gen(function* () {
        const service = yield* Transcript.Service
        file.text = `${history}${call}{"uuid":"half a line`

        const first = yield* service.page("ses_a", { limit: 50 })
        assert.lengthOf(first.messages, 50)
        assert.strictEqual(toolOf(first.messages.at(-1))?.state, "input-available")

        const seen = [...first.messages]

        for (let before = first.cursor.before; before !== null;) {
          const older = yield* service.page("ses_a", { before, limit: 50 })
          seen.unshift(...older.messages)
          before = older.cursor.before
        }

        const whole = new TextEncoder().encode(history + call)
        const decoded = claudeTranscript(linesOf(whole, CONVERSATION))
        assert.deepStrictEqual(
          seen.map((m) => m.id),
          decoded.map((m) => m.id),
        )
        assert.lengthOf(seen, 242)

        file.text = history + call + result
        reads.length = 0
        const after = yield* service.page("ses_a", { after: first.cursor.after!, limit: 50 })
        assert.isFalse(after.replaced)
        assert.deepStrictEqual(
          after.messages.map((m) => m.id),
          [first.messages.at(-1)!.id],
        )
        const done = after.messages[0]!
        assert.strictEqual(toolOf(done)?.state, "output-available")
        assert.deepInclude(done.parts.at(-1), { type: "text", text: "All green." })

        const quiet = yield* service.page("ses_a", { after: after.cursor.after!, limit: 50 })
        assert.deepStrictEqual(quiet, after, "nothing new is the last message again")

        const ref = toolOf(done)?.callProviderMetadata.vibest.ref
        assert.deepInclude((yield* service.part("ses_a", ref!)).part, { state: "output-available", output: "1 passed" })

        assert.deepStrictEqual(
          reads,
          [first.cursor.after, after.cursor.after, ref].map((place) => placeOf(place ?? undefined)),
          "each reads on from its place, none from the first line",
        )
      }).pipe(Effect.provide(transcript)),
  )

  it.effect("a turn that goes on with earlier tasks reads the conversation once, and leaves out rewound tasks", () =>
    Effect.gen(function* () {
      const service = yield* Transcript.Service

      const used = (id: string, name: string, input: Schema.Json) => [{ type: "tool_use", id, name, input }]
      const done = (id: string) => [{ type: "tool_result", tool_use_id: id, content: "ok" }]

      const created =
        record("p1", null, "user", "Fix the sum") +
        record("c1", "p1", "assistant", used("t1", "TaskCreate", { subject: "Fix the sum" })) +
        record("c2", "c1", "user", done("t1"), { task: { id: "1", subject: "Fix the sum" } })

      const rewound =
        record("r1", "c2", "user", "Something else") +
        record("r2", "r1", "assistant", used("t9", "TaskCreate", { subject: "Something else" })) +
        record("r3", "r2", "user", done("t9"), { task: { id: "2", subject: "Something else" } })

      file.text =
        created +
        rewound +
        record("p2", "c2", "user", "Go on") +
        record("c3", "p2", "assistant", used("t2", "TaskUpdate", { taskId: "1", status: "completed" })) +
        record("c4", "c3", "user", done("t2"), { success: true, taskId: "1" })

      const page = yield* service.page("ses_a", { limit: 50 })
      const turn = page.messages[2]!.id
      reads.length = 0
      const { messages } = yield* service.page("ses_a", { after: turn, limit: 50 })
      yield* service.page("ses_a", { after: turn, limit: 50 })
      const ref = T.refOf(messages[1]!.parts[0]!)!
      yield* service.part("ses_a", ref)
      assert.deepStrictEqual(reads, [placeOf(turn), 0, placeOf(turn), placeOf(ref)])
      assert.deepStrictEqual(messages, page.messages.slice(2))
      assert.deepStrictEqual(messages[1]?.parts.at(-1), {
        type: "data-vibest-todos",
        data: { toolCallId: "t2", items: [{ text: "Fix the sum", status: "completed" }] },
      })
    }).pipe(Effect.provide(transcript)),
  )

  it.effect(
    "a rewind past the last page's last message answers a fresh latest page, marked replaced, without the rewound messages",
    () =>
      Effect.gen(function* () {
        const service = yield* Transcript.Service
        file.text = through(17)

        const first = yield* service.page("ses_a", { limit: 50 })
        assert.include(texts(first), "Actually, stop")

        file.text = through(19)
        const after = yield* service.page("ses_a", { after: first.cursor.after!, limit: 50 })
        assert.isTrue(after.replaced)
        assert.notInclude(texts(after), "Actually, stop")
        assert.include(texts(after), "Run it again")
        assert.deepStrictEqual(after.messages[0]!.id, first.messages[0]!.id)
      }).pipe(Effect.provide(transcript)),
  )
})
