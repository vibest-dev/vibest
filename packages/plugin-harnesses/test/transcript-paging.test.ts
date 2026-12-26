import fs from "node:fs"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
import { Bus } from "@vibest/core/bus"
import { type ReadRange, textFiles } from "@vibest/core/fakes/files"
import { harnessLayer, PI } from "@vibest/core/fakes/harnesses"
import { Harnesses } from "@vibest/core/harness/registry"
import { InboxStore } from "@vibest/core/inbox/store"
import type { LoadedHarness } from "@vibest/core/plugin/domains"
import { Attachments } from "@vibest/core/session/attachments"
import { SessionStore } from "@vibest/core/session/store"
import { ROOT_FIRST_INPUT, withTask } from "@vibest/core/session/system-prompt"
import { Transcript } from "@vibest/core/session/transcript"
import { Environment } from "@vibest/schema/environment"
import { Harness } from "@vibest/schema/harness"
import { Transcript as T } from "@vibest/schema/transcript"
import { ConfigProvider, Effect, FileSystem, Layer, type Schema } from "effect"

import { agyReader } from "../src/agy-transcript.ts"
import { claudeReader, claudeTranscript, claudeTranscriptPath } from "../src/claude-transcript.ts"
import { piReader } from "../src/pi-transcript.ts"
import { linesOf } from "../src/transcript-file.ts"

const HOME = "/home/u"
const DIRECTORY = "/work/repo"
const CONVERSATION = "c0ffee"
const FILE = claudeTranscriptPath({ userHome: HOME, directory: DIRECTORY, harnessSessionId: CONVERSATION })
const file = { text: "" }

const record = (uuid: string, parentUuid: string | null, type: "user" | "assistant", content: Schema.Json) =>
  `${JSON.stringify({ uuid, parentUuid, type, timestamp: "2026-12-19T10:00:00.000Z", message: { role: type, content } })}\n`

const long = "x".repeat(10_000)

const snapshot = (messageId: string) =>
  `${JSON.stringify({ type: "file-history-snapshot", messageId, snapshot: { messageId, trackedFileBackups: { long } } })}\n`

const history = Array.from(
  { length: 120 },
  (_, i) =>
    record(`u${i}`, i === 0 ? null : `a${i - 1}`, "user", `prompt ${i}`) +
    snapshot(`u${i}`) +
    record(`a${i}`, `u${i}`, "assistant", [{ type: "text", text: `answer ${i} ${long}` }]),
).join("")

const call =
  record("u-run", "a119", "user", "run the tests") +
  record("a-run", "u-run", "assistant", [
    { type: "tool_use", id: "toolu_run", name: "Bash", input: { command: "pnpm test", description: "Run the tests" } },
  ])

const result =
  record("r-run", "a-run", "user", [{ type: "tool_result", tool_use_id: "toolu_run", content: "1 passed" }]) +
  record("a-done", "r-run", "assistant", [{ type: "text", text: "All green." }])

const reads: Array<ReadRange> = []

const fileSystem = textFiles((path) => (path === FILE ? file.text : undefined), reads)

const claude: LoadedHarness = {
  ...PI,
  id: Harness.Id.make("claude"),
  transcript: claudeReader(fileSystem),
}

const agy: LoadedHarness = {
  ...PI,
  id: Harness.Id.make("agy"),
  transcript: { ...agyReader(fileSystem), file: () => Effect.succeed(FILE) },
}

const pi: LoadedHarness = {
  ...PI,
  id: Harness.Id.make("pi"),
  transcript: { ...piReader(fileSystem), file: () => Effect.succeed(FILE) },
}

const transcriptOf = (harness: LoadedHarness, undeliveredTo: InboxStore.Interface["undeliveredTo"]) =>
  Transcript.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(FileSystem.FileSystem, fileSystem),
        Layer.mock(Bus.Service, { sequenceOf: () => Effect.succeed(1) }),
        Layer.mock(SessionStore.Service, {
          environmentId: Environment.Id.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
          executionsSince: () => Effect.succeed([]),
          sessionIdentity: () =>
            Effect.succeed({
              id: "ses_a",
              projectId: "prj_a",
              agent: "general",
              directory: DIRECTORY,
              harness: harness.id,
              harnessSessionId: CONVERSATION,
              parentSessionId: null,
            }) as never,
        }),
        Layer.mock(InboxStore.Service, { undeliveredTo }),
        Layer.mock(Attachments.Service, { shown: (_session, { text }) => Effect.succeed({ text, files: [] }) }),
        Layer.mock(Harnesses.Service, { all: [harness], find: () => harness }),
        harnessLayer(),
        ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME })),
      ),
    ),
  )

const transcript = transcriptOf(claude, () => Effect.succeed([]))

const fixture = fs.readFileSync(path.join(import.meta.dirname, "fixtures/claude-transcript.jsonl"), "utf8").split("\n")

const through = (line: number) => `${fixture.slice(0, line).join("\n")}\n`

const texts = (page: Transcript.Page) =>
  page.messages.flatMap((m) => m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])))

const toolOf = (message: T.Message | undefined) => message?.parts.find((part) => part.type === "dynamic-tool")

describe("Claude transcript paging", () => {
  it.effect(
    "over a long history: the latest page, older pages back to the first message, and a tool result written later comes back as the one message it completes",
    () =>
      Effect.gen(function* () {
        const service = yield* Transcript.Service
        file.text = history + call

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
        const after = yield* service.page("ses_a", { after: first.cursor.after!, limit: 50 })
        assert.isFalse(after.replaced)
        assert.deepStrictEqual(
          after.messages.map((m) => m.id),
          [first.messages.at(-1)!.id],
        )
        const done = after.messages[0]!
        assert.strictEqual(toolOf(done)?.state, "output-available")
        assert.deepInclude(done.parts.at(-1), { type: "text", text: "All green." })

        reads.length = 0
        const quiet = yield* service.page("ses_a", { after: after.cursor.after!, limit: 50 })
        assert.deepStrictEqual(quiet, { ...after, messages: [], turns: [], ends: new Set() })
        assert.deepStrictEqual(reads, [], "nothing new: the record is not read")
      }).pipe(Effect.provide(transcript)),
  )

  it.effect("an older page is read along the branch its place is on, whatever branch the lines after it are on", () =>
    Effect.gen(function* () {
      const service = yield* Transcript.Service
      const aside = record("aside", null, "user", "a branch of its own") + snapshot("aside").repeat(100)

      const at = history.indexOf('{"uuid":"u100"')
      const after = history.indexOf('{"uuid":"u101"')
      file.text = history.slice(0, after) + aside + history.slice(after)

      const older = yield* service.page("ses_a", { before: `${CONVERSATION}:${at}`, limit: 4 })
      assert.deepStrictEqual(
        older.messages.map((message) => message.role),
        ["user", "assistant", "user", "assistant"],
      )
      assert.include(texts(older), "prompt 99")
    }).pipe(Effect.provide(transcript)),
  )

  it.effect(
    "a question asked with others at once is answered by its own result, in whatever order the results came",
    () =>
      Effect.gen(function* () {
        const service = yield* Transcript.Service

        const assistant = (uuid: string, parentUuid: string, content: Schema.Json) =>
          `${JSON.stringify({ uuid, parentUuid, type: "assistant", message: { id: "msg_1", content: [content] } })}\n`

        const use = (id: string) => ({ type: "tool_use", id, name: "AskUserQuestion", input: { questions: [] } })

        const answers = (id: string) =>
          record(`r-${id}`, `c-${id}`, "user", [{ type: "tool_result", tool_use_id: id, content: `said ${id}` }])

        file.text =
          record("u", null, "user", "ask three") +
          assistant("c-one", "u", use("one")) +
          assistant("c-two", "c-one", use("two")) +
          assistant("c-three", "c-two", use("three")) +
          answers("three") +
          answers("one") +
          answers("two") +
          record("end", "r-two", "assistant", [{ type: "text", text: "Done." }])

        const page = yield* service.page("ses_a", { limit: 50 })
        const tools = page.messages[1]!.parts.filter((part) => part.type === "dynamic-tool")

        for (const { toolCallId, callProviderMetadata } of tools)
          assert.deepInclude((yield* service.part("ses_a", callProviderMetadata.vibest.ref)).part, {
            toolCallId,
            output: `said ${toolCallId}`,
          })

        assert.lengthOf(tools, 3)
      }).pipe(Effect.provide(transcript)),
  )

  it.effect("a line larger than a piece that is read, such as a picture, is on its page and on the older one", () =>
    Effect.gen(function* () {
      const service = yield* Transcript.Service
      const picture = "x".repeat(700_000)
      const shows = [{ type: "text", text: picture }]

      file.text =
        record("u0", null, "user", "one") +
        record("a0", "u0", "assistant", shows) +
        record("u1", "a0", "user", "two") +
        record("a1", "u1", "assistant", shows) +
        record("u2", "a1", "user", "three")

      const first = yield* service.page("ses_a", { limit: 3 })
      assert.isTrue(texts(first).join() === ["two", picture, "three"].join())
      const older = yield* service.page("ses_a", { before: first.cursor.before!, limit: 3 })
      assert.isTrue(texts(older).join() === ["one", picture].join())
    }).pipe(Effect.provide(transcript)),
  )

  it.effect(
    "a page, an older page, a part and a refresh of a long conversation read what they answer, not the file",
    () =>
      Effect.gen(function* () {
        const service = yield* Transcript.Service
        file.text = Array.from({ length: 10 }, (_, n) =>
          history
            .replaceAll(/"([ua])(\d+)"/g, `"$1${n}-$2"`)
            .replace('"parentUuid":null', `"parentUuid":${n === 0 ? null : `"a${n - 1}-119"`}`),
        ).join("")

        const amount = <A, E, R>(read: Effect.Effect<A, E, R>) =>
          Effect.gen(function* () {
            reads.length = 0
            const answer = yield* read

            return { answer, bytes: reads.reduce((total, { from, to }) => total + to - from, 0) }
          })

        const first = yield* amount(service.page("ses_a", { limit: 2 }))
        assert.lengthOf(first.answer.messages, 2)
        assert.isAtMost(first.bytes, 256 * 1024)

        const before = `${CONVERSATION}:${file.text.indexOf('{"uuid":"u5-60"')}`
        const older = yield* amount(service.page("ses_a", { before, limit: 2 }))
        assert.include(texts(older.answer), "prompt 59")
        assert.deepStrictEqual(older.answer.cursor.after, first.answer.messages.at(-1)!.id)
        assert.isAtMost(older.bytes, 3 * 256 * 1024)

        const refresh = yield* amount(service.page("ses_a", { after: first.answer.messages.at(-1)!.id, limit: 2 }))
        assert.deepStrictEqual(refresh.answer.messages, first.answer.messages.slice(-1))
        assert.isAtMost(refresh.bytes, 11_000)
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

const PICTURE = "iVBORw0K".repeat(90_000)

const opensThePicture = (harness: LoadedHarness, lines: ReadonlyArray<Schema.JsonObject>) =>
  Effect.gen(function* () {
    const service = yield* Transcript.Service
    file.text = lines.map((line) => `${JSON.stringify(line)}\n`).join("")

    const page = yield* service.page("ses_a", { limit: 50 })

    const refs = page.messages.flatMap(({ parts }) =>
      parts.flatMap((part) => (part.type === "file" ? T.refOf(part) : [])),
    )

    assert.lengthOf(refs, 1)

    const { part } = yield* service.part("ses_a", refs[0]!)

    assert.isTrue(part.type === "file" && part.url === `data:image/png;base64,${PICTURE}`)
  }).pipe(Effect.provide(transcriptOf(harness, () => Effect.succeed([]))))

describe("a large picture an agent looked at opens by the ref its page gives", () => {
  it.effect("Claude", () => {
    const line = (uuid: string, parentUuid: string | null, type: string, content: Schema.Json) => ({
      uuid,
      parentUuid,
      type,
      timestamp: "2026-12-26T10:00:00.000Z",
      message: { role: type, content },
    })

    const source = { type: "base64", data: PICTURE, media_type: "image/png" }

    return opensThePicture(claude, [
      line("u", null, "user", "Look at the logo."),
      line("a", "u", "assistant", [
        { type: "tool_use", id: "toolu_1", name: "Read", input: { file_path: "/work/repo/logo.png" } },
      ]),
      {
        ...line("r", "a", "user", [
          { tool_use_id: "toolu_1", type: "tool_result", content: [{ type: "image", source }] },
        ]),
        toolUseResult: { type: "image", file: { base64: PICTURE, type: "image/png", originalSize: 540_000 } },
      },
      line("e", "r", "assistant", [{ type: "text", text: "A green leaf." }]),
    ])
  })

  it.effect("Pi", () => {
    const line = (id: string, parentId: string | null, message: Schema.JsonObject) => ({
      type: "message",
      id,
      parentId,
      timestamp: "2026-12-26T10:00:00.000Z",
      message,
    })

    return opensThePicture(pi, [
      line("u", null, { role: "user", content: [{ type: "text", text: "Look at the logo." }] }),
      line("a", "u", {
        role: "assistant",
        content: [{ type: "toolCall", id: "call_1", name: "read", arguments: { path: "/work/repo/logo.png" } }],
        stopReason: "toolUse",
      }),
      line("r", "a", {
        role: "toolResult",
        toolCallId: "call_1",
        toolName: "read",
        content: [
          { type: "text", text: "Read image file [image/png]" },
          { type: "image", data: PICTURE, mimeType: "image/png" },
        ],
        isError: false,
      }),
      line("e", "r", { role: "assistant", content: [{ type: "text", text: "A green leaf." }], stopReason: "stop" }),
    ])
  })
})

const step = (index: number, type: string, content: string) =>
  `${JSON.stringify({ step_index: index, type, status: "DONE", created_at: `2026-12-25T17:02:5${index}Z`, content })}\n`

const asked = (index: number, text: string) =>
  step(
    index,
    "USER_INPUT",
    `<USER_REQUEST>\n${text}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: 2026-12-25T17:02:51Z.\n</ADDITIONAL_METADATA>`,
  )

describe("agy's commands in the background", () => {
  it.effect(
    "an older page says how one ended some turns later, and does not read on without end for one that runs",
    () =>
      Effect.gen(function* () {
        const service = yield* Transcript.Service
        const line = (value: Schema.JsonObject) => `${JSON.stringify(value)}\n`

        const started = (index: number) =>
          line({
            type: "PLANNER_RESPONSE",
            tool_calls: [{ name: "run_command", args: { CommandLine: `"${index}"` } }],
          }) + line({ step_index: index, type: "GENERIC", status: "RUNNING" })

        const talk = Array.from({ length: 60 }, (_, i) => asked(0, `${i}`) + step(1, "PLANNER_RESPONSE", long)).join("")
        const ended = `timestamp=2026-12-25T17:03:00Z Task id "c/task-2" finished with result:\nready\nLog: file:///x`
        const beginning = asked(0, "Start both") + started(2)

        const older = Effect.suspend(() =>
          service.page("ses_a", { before: `${CONVERSATION}:${file.text.indexOf('{"step_index":0', 1)}`, limit: 2 }),
        )

        const states = (answer: Transcript.Page) =>
          answer.messages.flatMap(({ parts }) =>
            parts.flatMap((part) => (part.type === "dynamic-tool" ? part.state : [])),
          )

        file.text = beginning + started(4).replace("RUNNING", "DONE") + talk + step(5, "SYSTEM_MESSAGE", ended) + talk
        assert.deepStrictEqual(states(yield* older), ["output-available", "output-available"])

        file.text = beginning + started(4) + talk.repeat(20)
        reads.length = 0
        assert.deepStrictEqual(states(yield* older), ["input-available", "input-available"])
        assert.isAtMost(
          reads.reduce((total, { from, to }) => total + to - from, 0),
          9 * 1024 * 1024,
        )
      }).pipe(Effect.provide(transcriptOf(agy, () => Effect.succeed([])))),
  )
})

describe("agy started without a task", () => {
  it.effect("the line vibest gives it first is not in its conversation, neither waiting nor read; the answer is", () =>
    Effect.gen(function* () {
      const service = yield* Transcript.Service
      file.text = asked(0, withTask("<vibest>\nYou are running inside vibest.\n</vibest>", ROOT_FIRST_INPUT))

      const opened = yield* service.page("ses_a", { limit: 50 })
      assert.deepStrictEqual(opened.messages, [])
      assert.deepStrictEqual(opened.waiting, [])

      file.text += step(1, "PLANNER_RESPONSE", "What shall I do?")
      const answered = yield* service.page("ses_a", { after: opened.cursor.after!, limit: 50 })
      assert.isFalse(answered.replaced)
      assert.deepStrictEqual(texts(answered), ["What shall I do?"])

      file.text += asked(2, "Open the shop.")
      assert.deepStrictEqual(texts(yield* service.page("ses_a", { limit: 50 })), ["What shall I do?", "Open the shop."])
    }).pipe(
      Effect.provide(
        transcriptOf(agy, (recipient) =>
          Effect.succeed([
            {
              id: 1,
              sender: { type: "user" },
              recipient,
              text: ROOT_FIRST_INPUT,
              status: "delivering",
              delivery: "queue",
              handoff: false,
              failed: null,
              enqueuedAt: 0,
              recallable: false,
            },
          ]),
        ),
      ),
    ),
  )
})
