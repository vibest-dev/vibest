import fs from "node:fs"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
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
import type { Transcript as T } from "@vibest/schema/transcript"
import { ByteSize, ConfigProvider, Effect, FileSystem, Layer, type Schema, Stream } from "effect"

import { agyReader } from "../src/agy-transcript.ts"
import { claudeReader, claudeTranscript, claudeTranscriptPath } from "../src/claude-transcript.ts"
import { linesOf } from "../src/transcript-file.ts"

const HOME = "/home/u"
const DIRECTORY = "/work/repo"
const CONVERSATION = "c0ffee"
const FILE = claudeTranscriptPath({ userHome: HOME, directory: DIRECTORY, harnessSessionId: CONVERSATION })
const file = { text: "" }

const record = (uuid: string, parentUuid: string | null, type: "user" | "assistant", content: Schema.Json) =>
  `${JSON.stringify({ uuid, parentUuid, type, timestamp: "2026-12-19T10:00:00.000Z", message: { role: type, content } })}\n`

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

const startOf = (options: { readonly offset?: ByteSize.Input | undefined } | undefined) =>
  options?.offset === undefined ? 0 : ByteSize.toNumberUnsafe(ByteSize.fromInputUnsafe(options.offset))

const fileSystem = FileSystem.makeNoop({
  exists: (path) => Effect.succeed(path === FILE),
  stream: (_, options) => Stream.make(new TextEncoder().encode(file.text).subarray(startOf(options))),
})

const claude: LoadedHarness = {
  ...PI,
  id: Harness.Id.make("claude"),
  transcript: claudeReader(fileSystem),
}

<<<<<<< bb5737a40286c97015115336d2b4c5c66106e69e
const transcript = Transcript.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      Layer.succeed(FileSystem.FileSystem, fileSystem),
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
      Layer.mock(InboxStore.Service, { undeliveredTo: () => Effect.succeed([]) }),
      Layer.mock(Attachments.Service, {}),
      Layer.mock(Harnesses.Service, { all: [claude], find: (id) => (id === "claude" ? claude : undefined) }),
      harnessLayer(),
      ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME })),
=======
const agy: LoadedHarness = {
  ...PI,
  id: Harness.Id.make("agy"),
  transcript: { ...agyReader(fileSystem), file: () => Effect.succeed(FILE) },
}

const transcriptOf = (harness: LoadedHarness, undeliveredTo: InboxStore.Interface["undeliveredTo"]) =>
  Transcript.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(FileSystem.FileSystem, fileSystem),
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
        Layer.mock(Harnesses.Service, { all: [harness], find: () => harness }),
        harnessLayer(),
        ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME })),
      ),
>>>>>>> origin/feat/chat-conversations
    ),
  )

const transcript = transcriptOf(claude, () => Effect.succeed([]))

const fixture = fs.readFileSync(path.join(import.meta.dirname, "fixtures/claude-transcript.jsonl"), "utf8").split("\n")

const through = (line: number) => `${fixture.slice(0, line).join("\n")}\n`

const texts = (page: T.Page) =>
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

        const quiet = yield* service.page("ses_a", { after: after.cursor.after!, limit: 50 })
        assert.deepStrictEqual(quiet, after, "nothing new is the last message again")

        const ref = toolOf(done)?.callProviderMetadata.vibest.ref
        assert.deepInclude((yield* service.part("ses_a", ref!)).part, { state: "output-available", output: "1 passed" })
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

const step = (index: number, type: string, content: string) =>
  `${JSON.stringify({ step_index: index, type, status: "DONE", created_at: `2026-12-25T17:02:5${index}Z`, content })}\n`

const asked = (index: number, text: string) =>
  step(
    index,
    "USER_INPUT",
    `<USER_REQUEST>\n${text}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: 2026-12-25T17:02:51Z.\n</ADDITIONAL_METADATA>`,
  )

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
            },
          ]),
        ),
      ),
    ),
  )
})
