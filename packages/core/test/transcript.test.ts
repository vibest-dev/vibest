import { assert, describe, it } from "@effect/vitest"
import { PI } from "@vibest/core/fakes/harnesses"
import { Harnesses } from "@vibest/core/harness/registry"
import type { LoadedHarness } from "@vibest/core/plugin/domains"
import { SessionStore } from "@vibest/core/session/store"
import { Transcript } from "@vibest/core/session/transcript"
import { Environment } from "@vibest/schema/environment"
import { Harness } from "@vibest/schema/harness"
import { Transcript as T } from "@vibest/schema/transcript"
import { ConfigProvider, Effect, Layer } from "effect"

const conversations = new Map<string, ReadonlyArray<string>>()
const reads: Array<number> = []

const state = { conversation: "c1" as string | null, harness: "fake" }

const partOf = (ref: string, text: string): T.Part =>
  text.startsWith("think ")
    ? T.reasoning(ref, text.slice(6))
    : text.startsWith("edit ")
      ? { type: "data-vibest-edit", data: { path: text.slice(5), added: 1, removed: 0 } }
      : { type: "text", text }

const definition: LoadedHarness = {
  ...PI,
  id: Harness.Id.make("fake"),
  transcript: ({ userHome, directory, harnessSessionId }, from) =>
    Effect.sync(() => {
      assert.deepStrictEqual([userHome, directory], ["/home/u", "/work"])
      reads.push(from)

      return (conversations.get(harnessSessionId) ?? []).slice(from).map((text, n) => {
        const ref = T.refAt(harnessSessionId, from + n)

        return { id: ref, role: "assistant", metadata: { harness: "fake" }, parts: [partOf(ref, text)] }
      })
    }),
}

const transcript = Transcript.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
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
      Layer.mock(Harnesses.Service, { all: [definition], find: (id) => (id === "fake" ? definition : undefined) }),
      ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME: "/home/u" })),
    ),
  ),
)

const page = (query: Partial<Transcript.PageQuery> = {}) =>
  Effect.flatMap(Transcript.Service, (s) => s.page("ses_a", { limit: 2, ...query }))

const texts = (p: T.Page) =>
  p.messages.map((m) => m.parts.map((part) => ("text" in part ? part.text : part.type)).join())

describe("Transcript", () => {
  it.effect(
    "pages from the end, before reads older messages, after reads the last message again and what came since (more than a page starts over)",
    () =>
      Effect.gen(function* () {
        conversations.set("c1", ["one", "think why", "three"])
        state.conversation = "c1"
        state.harness = "fake"

        const first = yield* page()
        assert.deepStrictEqual(texts(first), ["", "three"])
        assert.strictEqual(first.messages[0]!.parts[0]!.type, "reasoning")
        assert.deepStrictEqual(first.cursor, { before: "c1:1", after: "c1:2" })
        assert.isFalse(first.replaced)

        const older = yield* page({ before: first.cursor.before! })
        assert.deepStrictEqual(texts(older), ["one"])
        assert.isNull(older.cursor.before)

        conversations.set("c1", ["one", "think why", "three", "four", "five"])
        reads.length = 0
        const newer = yield* page({ after: first.cursor.after!, limit: 3 })
        assert.deepStrictEqual(reads, [2], "after reads from the last message on, not the whole conversation")
        assert.deepStrictEqual(texts(newer), ["three", "four", "five"])
        assert.deepStrictEqual(newer.cursor, { before: null, after: "c1:4" })
        assert.isFalse(newer.replaced)

        const tooMany = yield* page({ after: first.cursor.after! })
        assert.deepStrictEqual(texts(tooMany), ["four", "five"])
        assert.isTrue(tooMany.replaced, "more than a page changed: the reader starts over from the latest page")
      }).pipe(Effect.provide(transcript)),
  )

  it.effect("since answers what follows a known message, that message first, and else the whole conversation", () =>
    Effect.gen(function* () {
      conversations.set("c1", ["one", "two", "three"])
      state.conversation = "c1"
      state.harness = "fake"
      const service = yield* Transcript.Service

      const since = (messageId: string | undefined) =>
        Effect.map(service.since("ses_a", messageId), ({ messages, joined }) => [messages.length, joined])

      assert.deepStrictEqual(yield* since(undefined), [3, false])
      assert.deepStrictEqual(yield* since("c1:1"), [2, true])
      assert.deepStrictEqual(yield* since("c1:7"), [3, false])
      assert.deepStrictEqual(yield* since("c0:1"), [3, false])
    }).pipe(Effect.provide(transcript)),
  )

  it.effect("a new harness session id replaces the transcript: after answers its latest page, marked replaced", () =>
    Effect.gen(function* () {
      conversations.set("c1", ["old"])
      conversations.set("c2", ["new one", "new two", "new three"])
      state.conversation = "c1"
      state.harness = "fake"
      const before = yield* page()
      state.conversation = "c2"

      const after = yield* page({ after: before.cursor.after! })
      assert.isTrue(after.replaced)
      assert.deepStrictEqual(texts(after), ["new two", "new three"])
    }).pipe(Effect.provide(transcript)),
  )

  it.effect("part=<ref> answers that part's full content; an edit's path is relative to the session's directory", () =>
    Effect.gen(function* () {
      conversations.set("c1", ["edit /work/src/a.ts", "think the whole reason"])
      state.conversation = "c1"
      state.harness = "fake"
      const service = yield* Transcript.Service

      const listed = yield* page()
      assert.deepStrictEqual(listed.messages[0]!.parts[0], {
        type: "data-vibest-edit",
        data: { path: "src/a.ts", added: 1, removed: 0 },
      })
      reads.length = 0
      assert.deepStrictEqual((yield* service.part("ses_a", "c1:1")).part, T.reasoning("c1:1", "the whole reason"))
      assert.deepStrictEqual(reads, [1], "part reads from its own place on")
      assert.strictEqual((yield* Effect.flip(service.part("ses_a", "c1:999")))._tag, "TranscriptPartNotFound")
      assert.strictEqual((yield* Effect.flip(page({ before: "nonsense" })))._tag, "InvalidCursor")
    }).pipe(Effect.provide(transcript)),
  )

  it.effect("no transcript yet is an empty page; a harness without a reader says so in a notice", () =>
    Effect.gen(function* () {
      conversations.clear()
      state.conversation = "c1"
      state.harness = "fake"
      assert.deepStrictEqual(yield* page(), { messages: [], cursor: { before: null, after: null }, replaced: false })

      state.harness = "other"
      const unsupported = yield* page()
      assert.deepStrictEqual(unsupported.messages[0]!.parts, [
        T.notice("unsupported", "vibest cannot read other transcripts yet"),
      ])
    }).pipe(Effect.provide(transcript)),
  )
})
