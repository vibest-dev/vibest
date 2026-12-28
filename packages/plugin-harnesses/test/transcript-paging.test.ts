import fs from "node:fs"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
import { BotMessages } from "@vibest/core/bot/messages"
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
import { Session } from "@vibest/schema/session"
import { Transcript as T } from "@vibest/schema/transcript"
import { ConfigProvider, Effect, FileSystem, Layer, Path, type Schema } from "effect"

import { agyReader } from "../src/agy-transcript.ts"
import { claudeReader, claudeTranscriptPath } from "../src/claude-transcript.ts"
import { piReader } from "../src/pi-transcript.ts"
import { linesOf } from "../src/transcript-file.ts"
import { claudeMessages } from "./shown.ts"

const S = Session.Id.make("ses_aaaaaaaaaaaa0000000000000A")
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

const longTalk = (count: number) =>
  Array.from({ length: count }, (_, n) =>
    history
      .replaceAll(/"([ua])(\d+)"/g, `"$1${n}-$2"`)
      .replace('"parentUuid":null', `"parentUuid":${n === 0 ? null : `"a${n - 1}-119"`}`),
  ).join("")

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

interface Turn {
  readonly executionId: number
  readonly allocatedAt: number
  readonly endedAt: number | null
  readonly outcome: "completed" | null
  readonly failure: null
}

const turns: Array<Turn> = []

const ranTurns = (...minutes: ReadonlyArray<string>) => {
  turns.length = 0

  minutes.forEach((minute, n) =>
    turns.push({
      executionId: n + 1,
      allocatedAt: Date.parse(`${minute}:00Z`),
      endedAt: Date.parse(`${minute}:59Z`),
      outcome: "completed",
      failure: null,
    }),
  )
}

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

const transcriptOf = (harness: LoadedHarness) =>
  Transcript.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(FileSystem.FileSystem, fileSystem),
        Path.layer,
        Layer.mock(Bus.Service, { sequenceOf: () => Effect.succeed(1) }),
        Layer.mock(SessionStore.Service, {
          environmentId: Environment.Id.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
          executionsSince: (_, since) =>
            Effect.sync(() => turns.filter(({ endedAt }) => endedAt === null || endedAt >= since)),
          getSession: () => Effect.succeed(undefined),
          sessionIdentity: () =>
            Effect.succeed({
              id: S,
              projectId: "prj_a",
              agent: "general",
              directory: DIRECTORY,
              harness: harness.id,
              harnessSessionId: CONVERSATION,
              parentSessionId: null,
            }) as never,
        }),
        Layer.mock(BotMessages.Service, {}),
        Layer.mock(InboxStore.Service, { handedIn: () => Effect.succeed([]) }),
        Layer.mock(Attachments.Service, {}),
        Layer.mock(Harnesses.Service, { all: [harness], find: () => harness }),
        harnessLayer(),
        ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME })),
      ),
    ),
  )

const transcript = transcriptOf(claude)

const fixture = fs.readFileSync(path.join(import.meta.dirname, "fixtures/claude-transcript.jsonl"), "utf8").split("\n")

const through = (line: number) => `${fixture.slice(0, line).join("\n")}\n`

const list = (query: Partial<Transcript.ListQuery> = {}) =>
  Effect.map(
    Effect.flatMap(Transcript.Service, (service) => service.list(S, { limit: 50, ...query })),
    ({ data, cursor }) => ({ messages: data.toReversed(), cursor }),
  )

const get = (messageId: string, part?: string) =>
  Effect.flatMap(Transcript.Service, (service) => service.get(S, messageId, part))

const texts = ({ messages }: { readonly messages: ReadonlyArray<T.Message> }) =>
  messages.flatMap((m) => m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])))

const amount = <A, E, R>(read: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    reads.length = 0
    const answer = yield* read

    return { answer, bytes: reads.reduce((total, { from, to }) => total + to - from, 0) }
  })

const toolOf = (message: T.Message | undefined) => message?.parts.find((part) => part.type === "dynamic-tool")

describe("Claude transcript paging", () => {
  it.effect(
    "over a long history: the latest page, older pages back to the first message, and a tool result written later comes back as the one message it completes",
    () =>
      Effect.gen(function* () {
        file.text = history + call

        const first = yield* list()
        assert.lengthOf(first.messages, 50)
        assert.strictEqual(toolOf(first.messages.at(-1))?.state, "input-available")

        const seen = [...first.messages]

        for (let cursor = first.cursor.next; cursor !== undefined;) {
          const older = yield* list({ cursor })
          seen.unshift(...older.messages)
          cursor = older.cursor.next
        }

        const whole = new TextEncoder().encode(history + call)
        const decoded = claudeMessages(linesOf(whole, CONVERSATION))
        assert.deepStrictEqual(
          seen.map((m) => m.id),
          decoded.map((m) => m.id),
        )
        assert.lengthOf(seen, 242)

        file.text = history + call + result
        const after = yield* list({ cursor: first.cursor.previous })
        assert.deepStrictEqual(
          after.messages.map((m) => m.id),
          [first.messages.at(-1)!.id],
        )
        const done = after.messages[0]!
        assert.strictEqual(toolOf(done)?.state, "output-available")
        assert.deepInclude(done.parts.at(-1), { type: "text", text: "All green." })

        reads.length = 0
        assert.deepStrictEqual(yield* list({ cursor: after.cursor.previous }), { messages: [], cursor: after.cursor })
        assert.deepStrictEqual(reads, [], "nothing new: the record is not read")
      }).pipe(Effect.provide(transcript)),
  )

  it.effect("an older page is read along the branch its place is on, whatever branch the lines after it are on", () =>
    Effect.gen(function* () {
      const aside = record("aside", null, "user", "a branch of its own") + snapshot("aside").repeat(100)

      const at = history.indexOf('{"uuid":"u100"')
      const after = history.indexOf('{"uuid":"u101"')
      file.text = history.slice(0, after) + aside + history.slice(after)

      const older = yield* list({ cursor: `older:${CONVERSATION}:${at}`, limit: 4 })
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
        const assistant = (uuid: string, parentUuid: string, content: Schema.Json) =>
          `${JSON.stringify({ uuid, parentUuid, type: "assistant", message: { id: "msg_1", content: [content] } })}\n`

        const use = (id: string) => ({ type: "tool_use", id, name: "AskUserQuestion", input: { questions: [] } })

        const saidOf = (id: string) => ({ questions: [], answers: { Which: `said ${id}` } })

        const answers = (id: string) =>
          `${JSON.stringify({
            uuid: `r-${id}`,
            parentUuid: `c-${id}`,
            type: "user",
            message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] },
            toolUseResult: saidOf(id),
          })}\n`

        file.text =
          record("u", null, "user", "ask three") +
          assistant("c-one", "u", use("one")) +
          assistant("c-two", "c-one", use("two")) +
          assistant("c-three", "c-two", use("three")) +
          answers("three") +
          answers("one") +
          answers("two") +
          record("end", "r-two", "assistant", [{ type: "text", text: "Done." }])

        const { parts } = yield* get((yield* list()).messages[1]!.id)
        const tools = parts.filter((part) => part.type === "dynamic-tool")

        for (const tool of tools) assert.deepInclude(tool, { output: saidOf(tool.toolCallId) })

        assert.lengthOf(tools, 3)
      }).pipe(Effect.provide(transcript)),
  )

  it.effect("a line larger than a piece that is read, such as a picture, is on its page and on the older one", () =>
    Effect.gen(function* () {
      const picture = "x".repeat(700_000)
      const shows = [{ type: "text", text: picture }]

      file.text =
        record("u0", null, "user", "one") +
        record("a0", "u0", "assistant", shows) +
        record("u1", "a0", "user", "two") +
        record("a1", "u1", "assistant", shows) +
        record("u2", "a1", "user", "three")

      const first = yield* list({ limit: 3 })
      assert.isTrue(texts(first).join() === ["two", picture, "three"].join())
      const older = yield* list({ cursor: first.cursor.next, limit: 3 })
      assert.isTrue(texts(older).join() === ["one", picture].join())
    }).pipe(Effect.provide(transcript)),
  )

  it.effect(
    "a page, an older page, a message and a refresh of a long conversation read what they answer, not the file",
    () =>
      Effect.gen(function* () {
        file.text = longTalk(10)

        const first = yield* amount(list({ limit: 2 }))
        assert.lengthOf(first.answer.messages, 2)
        assert.isAtMost(first.bytes, 256 * 1024)

        const place = `${CONVERSATION}:${file.text.indexOf('{"uuid":"u5-60"')}`
        const older = yield* amount(list({ cursor: `older:${place}`, limit: 2 }))
        assert.include(texts(older.answer), "prompt 59")
        assert.isAtMost(older.bytes, 3 * 256 * 1024)

        const one = yield* amount(get(place))
        assert.include(texts({ messages: [one.answer] }), "prompt 60")
        assert.isAtMost(one.bytes, 3 * 256 * 1024)

        const last = first.answer.messages.at(-1)!
        const refresh = yield* amount(list({ cursor: `newer:${last.id}`, limit: 2 }))
        assert.deepStrictEqual(refresh.answer.messages, [last])
        assert.isAtMost(refresh.bytes, 11_000)
      }).pipe(Effect.provide(transcript)),
  )

  it.effect("the end of a short turn after a large one, and the picture in it, are read without the large one", () =>
    Effect.gen(function* () {
      ranTurns("2026-12-19T10:00", "2026-12-26T10:00")
      const source = { type: "base64", data: PICTURE, media_type: "image/png" }
      const looks = { type: "tool_use", id: "toolu_1", name: "Read", input: { file_path: "/work/repo/logo.png" } }

      const short = [
        record("u", "a9-119", "user", "Look at the logo."),
        record("a", "u", "assistant", [looks]),
        record("r", "a", "user", [
          { type: "tool_result", tool_use_id: "toolu_1", content: [{ type: "image", source }] },
        ]),
        record("e", "r", "assistant", [{ type: "text", text: "A green leaf." }]),
      ].map((line) => line.replace("2026-12-19", "2026-12-26"))

      file.text = longTalk(10) + short.join("")

      const listed = yield* amount(list({ limit: 2 }))
      const [answer, idle] = listed.answer.messages
      assert.isDefined(answer)
      assert.strictEqual(idle?.role, "system")
      assert.strictEqual(answer.metadata.executionId, 2)
      const picture = answer.parts.find((part) => part.type === "file")
      assert.deepInclude(picture, {
        url: "",
        providerMetadata: { vibest: { ref: `${answer.id}.file0`, size: 540_000 } },
      })
      assert.isAtMost(listed.bytes, 3 * 1024 * 1024)

      const opened = yield* amount(get(answer.id))
      assert.strictEqual(opened.answer.metadata.executionId, 2)
      const whole = opened.answer.parts.find((part) => part.type === "file")
      assert.isTrue(whole?.url === `data:image/png;base64,${PICTURE}`)
      assert.isAtMost(opened.bytes, 2 * 1024 * 1024)

      const place = `${CONVERSATION}:${file.text.indexOf('{"uuid":"u"')}`
      const prompt = yield* amount(get(place))
      assert.strictEqual(prompt.answer.metadata.executionId, 2)
      assert.isAtMost(prompt.bytes, 256 * 1024)
    }).pipe(Effect.ensuring(Effect.sync(() => ranTurns())), Effect.provide(transcript)),
  )

  it.effect("one picture of a message with many is read alone, by its ref; a ref it does not have is not found", () =>
    Effect.gen(function* () {
      const source = { type: "base64", data: PICTURE, media_type: "image/png" }

      const looks = Array.from({ length: 12 }, (_, n) => {
        const id = `toolu_${n}`

        return (
          record(`a${n}`, n === 0 ? "u" : `r${n - 1}`, "assistant", [
            { type: "tool_use", id, name: "Read", input: { file_path: `/work/repo/${n}.png` } },
          ]) +
          record(`r${n}`, `a${n}`, "user", [
            { type: "tool_result", tool_use_id: id, content: [{ type: "image", source }] },
          ])
        )
      })

      file.text = record("u", null, "user", "Look at the pages.") + looks.join("")

      const { id, role, metadata, parts } = (yield* list()).messages[1]!
      const picture = parts.filter((part) => part.type === "file")[7]!
      const { ref } = picture.providerMetadata.vibest
      const one = yield* amount(get(id, ref))
      assert.strictEqual(one.answer.parts.length, 1)
      assert.isTrue(
        JSON.stringify(one.answer) ===
          JSON.stringify({ id, role, metadata, parts: [{ ...picture, url: `data:image/png;base64,${PICTURE}` }] }),
      )
      assert.isAtMost(one.bytes, 3 * 1024 * 1024)

      for (const unknown of [`${ref}9`, "file:1/shot.png", "nonsense"])
        assert.strictEqual((yield* Effect.flip(get(id, unknown)))._tag, "MessageNotFound")
    }).pipe(Effect.provide(transcript)),
  )

  it.effect("a rewind past the last message makes the cursor one of a record that is gone", () =>
    Effect.gen(function* () {
      file.text = through(17)

      const first = yield* list()
      assert.include(texts(first), "Actually, stop")

      file.text = through(19)
      const gone = yield* Effect.flip(list({ cursor: first.cursor.previous }))
      assert.strictEqual(gone._tag, "InvalidCursor")
      const now = yield* list()
      assert.notInclude(texts(now), "Actually, stop")
      assert.include(texts(now), "Run it again")
      assert.deepStrictEqual(now.messages[0]!.id, first.messages[0]!.id)
    }).pipe(Effect.provide(transcript)),
  )
})

const PICTURE = "iVBORw0K".repeat(90_000)

const opensThePicture = (harness: LoadedHarness, lines: ReadonlyArray<Schema.JsonObject>) =>
  Effect.gen(function* () {
    file.text = lines.map((line) => `${JSON.stringify(line)}\n`).join("")

    const holder = (yield* list()).messages.find(({ parts }) => parts.some(({ type }) => type === "file"))
    assert.isDefined(holder)
    const pictures = (yield* get(holder.id)).parts.filter((part) => part.type === "file")

    assert.lengthOf(pictures, 1)
    assert.isTrue(pictures[0]?.url === `data:image/png;base64,${PICTURE}`)
  }).pipe(Effect.provide(transcriptOf(harness)))

describe("a large picture an agent looked at is in its message", () => {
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
          list({ cursor: `older:${CONVERSATION}:${file.text.indexOf('{"step_index":0', 1)}`, limit: 2 }),
        )

        const states = ({ messages }: { readonly messages: ReadonlyArray<T.Message> }) =>
          messages.flatMap(({ parts }) => parts.flatMap((part) => (part.type === "dynamic-tool" ? part.state : [])))

        file.text = beginning + started(4).replace("RUNNING", "DONE") + talk + step(5, "SYSTEM_MESSAGE", ended) + talk
        assert.deepStrictEqual(states(yield* older), ["output-available", "output-available"])

        file.text = beginning + started(4) + talk.repeat(20)
        reads.length = 0
        assert.deepStrictEqual(states(yield* older), ["input-available", "input-available"])
        assert.isAtMost(
          reads.reduce((total, { from, to }) => total + to - from, 0),
          9 * 1024 * 1024,
        )
      }).pipe(Effect.provide(transcriptOf(agy))),
  )
})

describe("a command agy started in one turn that ends in the next", () => {
  it.effect("is read again with the cursor of each page until it has ended", () =>
    Effect.gen(function* () {
      const at = (minute: number, line: string) => line.replace("T17:02", `T17:0${minute}`)

      const started =
        `${JSON.stringify({
          type: "PLANNER_RESPONSE",
          tool_calls: [{ name: "run_command", args: { CommandLine: '"sleep 90"' } }],
        })}\n` + `${JSON.stringify({ step_index: 2, type: "GENERIC", status: "RUNNING" })}\n`

      const ended = `timestamp=2026-12-25T17:05:03Z Task id "c/task-2" finished with result:\nready\nLog: file:///x`

      const states = ({ messages }: { readonly messages: ReadonlyArray<T.Message> }) =>
        messages.flatMap(({ parts }) => parts.flatMap((part) => (part.type === "dynamic-tool" ? part.state : [])))

      ranTurns("2026-12-25T17:03", "2026-12-25T17:04")
      file.text = at(3, asked(0, "Hello")) + at(3, step(1, "PLANNER_RESPONSE", "Hello."))
      const place = `${CONVERSATION}:${file.text.length}`
      file.text += at(4, asked(0, "Start it")) + started + at(4, step(3, "PLANNER_RESPONSE", "It runs."))
      const first = yield* list()
      assert.deepStrictEqual(states(first), ["input-available"])

      const refreshed = Effect.fnUntraced(function* (cursor: string | undefined) {
        const answer = yield* list({ cursor })
        const { messages } = yield* list()
        assert.deepStrictEqual(answer.messages, messages.slice(messages.findIndex(({ id }) => id === place)))

        return answer
      })

      ranTurns("2026-12-25T17:03", "2026-12-25T17:04", "2026-12-25T17:05")
      file.text += at(5, asked(0, "Meanwhile")) + at(5, step(1, "PLANNER_RESPONSE", "I waited."))
      const second = yield* refreshed(first.cursor.previous)
      assert.deepStrictEqual(states(second), ["input-available"])
      const cut = yield* list({ limit: 5 })
      assert.deepStrictEqual(texts(cut), ["It runs.", "Meanwhile", "I waited."])

      file.text += at(5, step(4, "SYSTEM_MESSAGE", ended)) + at(5, step(5, "PLANNER_RESPONSE", "It is ready."))
      const third = yield* refreshed(second.cursor.previous)
      assert.deepStrictEqual(states(third), ["output-available"])
      const without = yield* list({ cursor: cut.cursor.previous })
      assert.deepStrictEqual(states(without), ["output-available"], "its prompt was not on the page")

      const last = yield* list({ cursor: third.cursor.previous?.replace(/@.*/, "") })
      assert.deepStrictEqual(texts(last), ["Meanwhile", "I waited.", "It is ready."])
    }).pipe(Effect.ensuring(Effect.sync(() => ranTurns())), Effect.provide(transcriptOf(agy))),
  )
})

describe("agy, whose times are whole seconds", () => {
  it.effect("a turn that begins in the second the one before it ended has its messages, in a list and alone", () =>
    Effect.gen(function* () {
      const at = (second: number, line: string) => line.replaceAll(/17:02:5\d/g, `17:02:${second}`)

      ranTurns("2026-12-25T17:02", "2026-12-25T17:03")
      turns[0] = { ...turns[0]!, endedAt: Date.parse("2026-12-25T17:02:22.900Z") }
      turns[1] = { ...turns[1]!, allocatedAt: Date.parse("2026-12-25T17:02:23.200Z") }
      file.text =
        at(20, asked(0, "Hello") + step(1, "PLANNER_RESPONSE", "Hello.")) +
        at(23, asked(2, "And now?") + step(3, "PLANNER_RESPONSE", "Now too."))

      const said = (yield* list()).messages.filter(({ role }) => role !== "system")
      assert.deepStrictEqual(
        said.map(({ metadata }) => metadata.executionId),
        [1, 1, 2, 2],
      )
      assert.deepStrictEqual(yield* Effect.forEach(said, ({ id }) => get(id)), said)
    }).pipe(Effect.ensuring(Effect.sync(() => ranTurns())), Effect.provide(transcriptOf(agy))),
  )
})

describe("agy started without a task", () => {
  it.effect("the line vibest gives it first is not in its conversation; the answer is", () =>
    Effect.gen(function* () {
      file.text = asked(0, withTask("<vibest>\nYou are running inside vibest.\n</vibest>", ROOT_FIRST_INPUT))
      const opened = yield* list()
      assert.deepStrictEqual(opened.messages, [])

      file.text += step(1, "PLANNER_RESPONSE", "What shall I do?")
      assert.deepStrictEqual(texts(yield* list({ cursor: opened.cursor.previous })), ["What shall I do?"])

      file.text += asked(2, "Open the shop.")
      assert.deepStrictEqual(texts(yield* list()), ["What shall I do?", "Open the shop."])
    }).pipe(Effect.provide(transcriptOf(agy))),
  )
})
