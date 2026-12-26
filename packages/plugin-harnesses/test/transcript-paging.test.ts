import fs from "node:fs"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
import { textFilesLayer } from "@vibest/core/fakes/files"
import { harnessLayer, PI } from "@vibest/core/fakes/harnesses"
import { Harnesses } from "@vibest/core/harness/registry"
import { InboxStore } from "@vibest/core/inbox/store"
import type { LoadedHarness } from "@vibest/core/plugin/domains"
import { SessionStore } from "@vibest/core/session/store"
import { Transcript } from "@vibest/core/session/transcript"
import { linesOf } from "@vibest/core/session/transcript-file"
import { Environment } from "@vibest/schema/environment"
import { Harness } from "@vibest/schema/harness"
import type { Transcript as T } from "@vibest/schema/transcript"
import { ConfigProvider, Effect, Layer, type Schema } from "effect"

import { claudeTranscript, claudeTranscriptPath } from "../src/claude-transcript.ts"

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

const claude: LoadedHarness = {
  ...PI,
  id: Harness.Id.make("claude"),
  transcript: { path: claudeTranscriptPath, decode: claudeTranscript },
}

const transcript = Transcript.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      textFilesLayer((path) => (path === FILE ? file.text : undefined)),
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
      Layer.mock(Harnesses.Service, { all: [claude], find: (id) => (id === "claude" ? claude : undefined) }),
      harnessLayer(),
      ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME })),
    ),
  ),
)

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

  it.effect("a step of several at once is answered by its own result, in whatever order the results came", () =>
    Effect.gen(function* () {
      const service = yield* Transcript.Service

      const assistant = (uuid: string, parentUuid: string, content: Schema.Json) =>
        `${JSON.stringify({ uuid, parentUuid, type: "assistant", message: { id: "msg_1", content: [content] } })}\n`

      const use = (id: string) => ({ type: "tool_use", id, name: "Bash", input: { command: `echo ${id}` } })

      const answers = (id: string) =>
        record(`r-${id}`, `c-${id}`, "user", [{ type: "tool_result", tool_use_id: id, content: `said ${id}` }])

      file.text =
        record("u", null, "user", "run three") +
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
