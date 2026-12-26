import { assert, describe, it } from "@effect/vitest"
import { PI } from "@vibest/core/fakes/harnesses"
import { openMessages } from "@vibest/core/fakes/transcript"
import { Harness as HarnessHost } from "@vibest/core/harness"
import { Harnesses } from "@vibest/core/harness/registry"
import { InboxStore } from "@vibest/core/inbox/store"
import type { LoadedHarness } from "@vibest/core/plugin/domains"
import { Attachments } from "@vibest/core/session/attachments"
import { SessionStore } from "@vibest/core/session/store"
import { Transcript } from "@vibest/core/session/transcript"
import { Environment } from "@vibest/schema/environment"
import { Harness } from "@vibest/schema/harness"
import { Transcript as T } from "@vibest/schema/transcript"
import { ConfigProvider, Effect, FileSystem, Layer } from "effect"

const files = new Map<string, string>()
const reads: Array<string> = []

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
        : line.text.startsWith("picture ")
          ? {
              id: line.ref,
              role: "user",
              metadata: { harness: "fake" },
              parts: [T.file(line.ref, { mediaType: "image/png", url: line.text.slice(8), size: 2 })],
            }
          : { id: line.ref, role: "user", metadata: { harness: "fake" }, parts: [{ type: "text", text: line.text }] },
  )

const linesFrom = (text: string, key: string, from: number) => {
  const lines = text.slice(from).split("\n").slice(0, -1)

  return lines.map((line, n) => ({
    ref: T.refAt(key, from + lines.slice(0, n).reduce((size, each) => size + each.length + 1, 0)),
    text: line,
  }))
}

const definition: LoadedHarness = {
  ...PI,
  id: Harness.Id.make("fake"),
  transcript: {
    configDirEnv: "FAKE_CONFIG_DIR",
    file: (s) => Effect.succeed(`${s.configDir ?? `${s.userHome}/t`}/${s.directory}/${s.harnessSessionId}.jsonl`),
    open: openMessages((path, key) => decode(linesFrom(files.get(path) ?? "", key, 0)), reads),
    attachment: (_file, url) => Effect.succeed(url === "/leaf.png" ? new TextEncoder().encode("hi") : undefined),
  },
}

const transcript = Transcript.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      FileSystem.layerNoop({ exists: (path) => Effect.succeed(files.has(path)) }),
      Layer.mock(SessionStore.Service, {
        conversationSince: () => Effect.succeed(0),
        executionsSince: () => Effect.succeed([]),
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
      Layer.mock(Attachments.Service, {}),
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
    "pages from the end, before reads older messages, after reads the last message again and what was written since (more than a page starts over)",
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
          ["c1:14", "c1:20", "c1:25"],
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
      assert.deepStrictEqual(reads, ["c1:20"], "part reads from its own line on")
      assert.strictEqual((yield* Effect.flip(service.part("ses_a", "c1:999")))._tag, "TranscriptPartNotFound")
      assert.strictEqual((yield* Effect.flip(page({ before: "nonsense" })))._tag, "InvalidCursor")
    }).pipe(Effect.provide(transcript)),
  )

  it.effect("a page says a picture's size, and only its part reads the picture; one that is gone is no part", () =>
    Effect.gen(function* () {
      files.set(FILE, "picture /leaf.png\npicture /gone.png\n")
      state.conversation = "c1"
      state.harness = "fake"
      const service = yield* Transcript.Service
      const leaf = (url: string) => T.file("c1:0", { mediaType: "image/png", url, size: 2 })

      assert.deepStrictEqual((yield* page()).messages[0]!.parts, [leaf("")])
      assert.deepStrictEqual((yield* service.part("ses_a", "c1:0")).part, leaf("data:image/png;base64,aGk="))
      assert.strictEqual((yield* Effect.flip(service.part("ses_a", "c1:18")))._tag, "TranscriptPartNotFound")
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
        T.notice("unsupported", "Vibest cannot read other transcripts yet"),
      ])
    }).pipe(Effect.provide(transcript)),
  )
})
