import { assert, describe, it } from "@effect/vitest"
import { type ReadRange, textFilesLayer } from "@vibest/core/fakes/files"
import { PI } from "@vibest/core/fakes/harnesses"
import { Harness as HarnessHost } from "@vibest/core/harness"
import { Harnesses } from "@vibest/core/harness/registry"
import { InboxStore } from "@vibest/core/inbox/store"
import type { LoadedHarness } from "@vibest/core/plugin/domains"
import { SessionStore } from "@vibest/core/session/store"
import { Transcript } from "@vibest/core/session/transcript"
import { Environment } from "@vibest/schema/environment"
import { Harness } from "@vibest/schema/harness"
import { Transcript as T } from "@vibest/schema/transcript"
import { ConfigProvider, Effect, Layer } from "effect"

const files = new Map<string, string>()
const reads: Array<ReadRange> = []

const state = { conversation: "c1" as string | null, harness: "fake", configDir: undefined as string | undefined }

const decode: T.Decode = (lines) =>
  lines.map((line) =>
    line.text.startsWith("think ")
      ? {
          id: line.ref,
          role: "assistant",
          metadata: { harness: "fake" },
          parts: [T.reasoning(line.ref, line.text.slice(6))],
        }
      : line.text.startsWith("edit ")
        ? {
            id: line.ref,
            role: "assistant",
            metadata: { harness: "fake" },
            parts: [
              {
                type: "data-vibest-edit",
                data: { toolCallId: line.ref, path: line.text.slice(5), added: 1, removed: 0 },
              },
            ],
          }
        : { id: line.ref, role: "user", metadata: { harness: "fake" }, parts: [{ type: "text", text: line.text }] },
  )

const definition: LoadedHarness = {
  ...PI,
  id: Harness.Id.make("fake"),
  transcript: {
    configDirEnv: "FAKE_CONFIG_DIR",
    path: (s) => `${s.configDir ?? `${s.userHome}/t`}/${s.directory}/${s.harnessSessionId}.jsonl`,
    decode,
  },
}

const transcript = Transcript.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      textFilesLayer((path) => files.get(path), reads),
      Layer.mock(SessionStore.Service, {
        environmentId: Environment.Id.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
        sessionIdentity: (id: string) =>
          Effect.succeed(
            id === "ses_a"
              ? {
                  id: "ses_a",
                  projectId: "prj_a",
                  agent: "general",
                  directory: "/work",
                  harness: state.harness,
                  harnessSessionId: state.conversation,
                  parentSessionId: null,
                }
              : undefined,
          ) as never,
      }),
      Layer.mock(InboxStore.Service, { undeliveredTo: () => Effect.succeed([]) }),
      Layer.mock(Harnesses.Service, { all: [definition], find: (id) => (id === "fake" ? definition : undefined) }),
      Layer.mock(HarnessHost.Service, {
        loginEnv: (name) => Effect.succeed(name === "FAKE_CONFIG_DIR" ? state.configDir : undefined),
      }),
      ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME: "/home/u" })),
    ),
  ),
)

const FILE = "/home/u/t//work/c1.jsonl"

const page = (query: Partial<Transcript.PageQuery> = {}) =>
  Effect.flatMap(Transcript.Service, (s) => s.page("ses_a", { limit: 2, ...query }))

const texts = (p: T.Page) =>
  p.messages.map((m) => m.parts.map((part) => ("text" in part ? part.text : part.type)).join())

describe("Transcript", () => {
  it.effect(
    "pages from the end, before reads older messages, after reads the last message again and what was written since (more than a page starts over), a partial last line is left out",
    () =>
      Effect.gen(function* () {
        files.set(FILE, "one\n")
        state.conversation = "c1"
        state.harness = "fake"

        const only = yield* page()
        assert.deepStrictEqual(yield* page({ after: only.cursor.after! }), only, "the first message read again")

        files.set(FILE, "one\nthink why\nthree\npart")

        const first = yield* page()
        assert.deepStrictEqual(texts(first), ["", "three"])
        assert.strictEqual(first.messages[0]!.parts[0]!.type, "reasoning")
        assert.deepStrictEqual(first.cursor, { before: "c1:4", after: "c1:14" })
        assert.isFalse(first.replaced)

        const older = yield* page({ before: first.cursor.before! })
        assert.deepStrictEqual(texts(older), ["one"])
        assert.isNull(older.cursor.before)

        assert.deepStrictEqual(texts(yield* page({ after: first.cursor.after! })), ["three"])

        files.set(FILE, "one\nthink why\nthree\nfour\nfive\n")
        reads.length = 0
        const newer = yield* page({ after: first.cursor.after!, limit: 3 })
        assert.deepStrictEqual(
          reads,
          [{ from: 14, to: 30 }],
          "after reads from the last message on, not the whole file",
        )
        assert.deepStrictEqual(texts(newer), ["three", "four", "five"])
        assert.deepStrictEqual(newer.cursor, { before: null, after: "c1:25" })
        assert.isFalse(newer.replaced)

        const tooMany = yield* page({ after: first.cursor.after! })
        assert.deepStrictEqual(texts(tooMany), ["four", "five"])
        assert.isTrue(tooMany.replaced, "more than a page changed: the reader starts over from the latest page")
      }).pipe(Effect.provide(transcript)),
  )

  it.effect("a new harness session id replaces the transcript: after answers its latest page, marked replaced", () =>
    Effect.gen(function* () {
      files.set(FILE, "old\n")
      files.set("/home/u/t//work/c2.jsonl", "new one\nnew two\nnew three\n")
      state.conversation = "c1"
      state.harness = "fake"
      const before = yield* page()
      state.conversation = "c2"

      const after = yield* page({ after: before.cursor.after! })
      assert.isTrue(after.replaced)
      assert.deepStrictEqual(texts(after), ["new two", "new three"])
    }).pipe(Effect.provide(transcript)),
  )

  it.effect(
    "reads the config folder the user's login shell names, and the usual one for a session from before it was set",
    () =>
      Effect.gen(function* () {
        files.clear()
        files.set(FILE, "before\n")
        files.set("/home/u/other//work/c2.jsonl", "after\n")
        state.harness = "fake"
        state.configDir = "/home/u/other"

        state.conversation = "c1"
        assert.deepStrictEqual(texts(yield* page()), ["before"])
        state.conversation = "c2"
        assert.deepStrictEqual(texts(yield* page()), ["after"])
      }).pipe(Effect.ensuring(Effect.sync(() => (state.configDir = undefined))), Effect.provide(transcript)),
  )

  it.effect("part=<ref> answers that part's full content; an edit's path is relative to the session's directory", () =>
    Effect.gen(function* () {
      files.set(FILE, "edit /work/src/a.ts\nthink the whole reason\n")
      state.conversation = "c1"
      state.harness = "fake"
      const service = yield* Transcript.Service

      const listed = yield* page()
      assert.deepStrictEqual(listed.messages[0]!.parts[0], {
        type: "data-vibest-edit",
        data: { toolCallId: "c1:0", path: "src/a.ts", added: 1, removed: 0 },
      })
      reads.length = 0
      assert.deepStrictEqual((yield* service.part("ses_a", "c1:20")).part, T.reasoning("c1:20", "the whole reason"))
      assert.deepStrictEqual(reads, [{ from: 20, to: 43 }], "part reads from its own line on")
      assert.strictEqual((yield* Effect.flip(service.part("ses_a", "c1:999")))._tag, "TranscriptPartNotFound")
      assert.strictEqual((yield* Effect.flip(page({ before: "nonsense" })))._tag, "InvalidCursor")
    }).pipe(Effect.provide(transcript)),
  )

  it.effect(
    "a page, an older page, a part and a refresh of a long conversation read what they answer, not the file",
    () =>
      Effect.gen(function* () {
        const line = (i: number) => `think ${i} ${"x".repeat(1000)}`.padEnd(1023, "x")

        files.set(FILE, Array.from({ length: 10_000 }, (_, i) => `${i % 2 === 0 ? `say ${i}` : line(i)}\n`).join(""))
        state.conversation = "c1"
        state.harness = "fake"
        const service = yield* Transcript.Service

        const amount = <A, E, R>(read: Effect.Effect<A, E, R>) =>
          Effect.gen(function* () {
            reads.length = 0
            const answer = yield* read

            return { answer, bytes: reads.reduce((total, { from, to }) => total + to - from, 0) }
          })

        const first = yield* amount(page())
        assert.deepStrictEqual(texts(first.answer), ["say 9998", ""])
        assert.isAtMost(first.bytes, 256 * 1024)

        const middle = files.get(FILE)!.indexOf("say 5000\n")
        const older = yield* amount(page({ before: `c1:${middle}` }))
        assert.deepStrictEqual(texts(older.answer), ["say 4998", ""])
        assert.deepStrictEqual(older.answer.cursor.after, first.answer.cursor.after)
        assert.isAtMost(older.bytes, 3 * 256 * 1024)

        const part = yield* amount(service.part("ses_a", `c1:${middle + "say 5000\n".length}`))
        assert.deepStrictEqual(part.answer.part, T.reasoning(`c1:${middle + 9}`, line(5001).slice(6)))
        assert.isAtMost(part.bytes, 256 * 1024)

        const refresh = yield* amount(page({ after: first.answer.cursor.after! }))
        assert.deepStrictEqual(refresh.answer.messages, first.answer.messages.slice(-1))
        assert.strictEqual(refresh.bytes, 1024)
      }).pipe(Effect.provide(transcript)),
  )

  it.effect("a line larger than a piece that is read, such as a picture, is on its page and on the older one", () =>
    Effect.gen(function* () {
      const picture = `think ${"x".repeat(700_000)}`
      files.set(FILE, `one\n${picture}\ntwo\n${picture}\nthree\n`)
      state.conversation = "c1"
      state.harness = "fake"

      const first = yield* page({ limit: 3 })
      assert.deepStrictEqual(texts(first), ["two", "", "three"])
      assert.deepStrictEqual(texts(yield* page({ before: first.cursor.before!, limit: 3 })), ["one", ""])
    }).pipe(Effect.provide(transcript)),
  )

  it.effect("no transcript yet is an empty page; a harness without a reader says so in a notice", () =>
    Effect.gen(function* () {
      files.clear()
      state.conversation = "c1"
      state.harness = "fake"
      assert.deepStrictEqual(yield* page(), {
        messages: [],
        turns: [],
        waiting: [],
        cursor: { before: null, after: null },
        replaced: false,
      })

      state.harness = "other"
      const unsupported = yield* page()
      assert.deepStrictEqual(unsupported.messages[0]!.parts, [
        T.notice("unsupported", "vibest cannot read other transcripts yet"),
      ])
    }).pipe(Effect.provide(transcript)),
  )
})
