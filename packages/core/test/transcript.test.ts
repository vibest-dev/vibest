import { assert, describe, it } from "@effect/vitest"
import { Bus } from "@vibest/core/bus"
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
import { Session } from "@vibest/schema/session"
import { Transcript as T } from "@vibest/schema/transcript"
import { ConfigProvider, Effect, Fiber, FileSystem, Layer, Path, Queue, Stream } from "effect"
import { TestClock } from "effect/testing"

const S = Session.Id.make("ses_aaaaaaaaaaaa0000000000000A")

const files = new Map<string, string>()
const reads: Array<string> = []

const state = {
  conversation: "c1" as string | null,
  harness: "fake",
  configDir: undefined as string | undefined,
  own: 7,
  looks: 0,
  watches: 0,
  tell: (_name: string): void => undefined,
}

const watchFolder = () =>
  Stream.callback<FileSystem.WatchEvent>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        state.watches++
        // oxlint-disable-next-line anti-slop-effect/no-manual-tagged-construction -- FileSystem.WatchEvent has no constructor
        state.tell = (path) => void Queue.offerUnsafe(queue, { _tag: "Update", path })
      }),
      () => Effect.sync(() => state.watches--),
    ),
  )

const decode = (lines: ReadonlyArray<T.Line>): ReadonlyArray<T.Read> =>
  lines.map((line) =>
    line.text.startsWith("think ")
      ? {
          id: line.ref,
          role: "assistant",
          metadata: { harness: "fake" },
          parts: [T.reasoning(line.ref)],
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
          : line.text.startsWith("bad ")
            ? {
                id: line.ref,
                role: "assistant",
                metadata: { harness: "fake" },
                parts: [T.notice("unsupported", "a fake transcript line Vibest cannot read")],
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
    version: (path) => Effect.sync(() => (state.looks++, files.get(path)?.length)),
    open: openMessages((path, key) => decode(linesFrom(files.get(path) ?? "", key, 0)), reads),
    attachment: (_file, url) => Effect.succeed(url === "/leaf.png" ? new TextEncoder().encode("hi") : undefined),
  },
}

const transcript = Transcript.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      FileSystem.layerNoop({ exists: (path) => Effect.succeed(files.has(path)), watch: watchFolder }),
      Path.layer,
      Layer.mock(Bus.Service, {
        sequenceOf: () => Effect.sync(() => state.own),
        storedOf: () => Effect.succeed([]),
      }),
      Layer.mock(SessionStore.Service, {
        executionsSince: () => Effect.succeed([]),
        environmentId: Environment.Id.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
        sessionIdentity: (id: string) =>
          Effect.succeed(
            id === S
              ? {
                  id: S,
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
      Layer.mock(InboxStore.Service, {}),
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

const list = (query: Partial<Transcript.ListQuery> = {}) =>
  Effect.flatMap(Transcript.Service, (s) => s.list(S, { limit: 2, ...query }))

const get = (messageId: string) => Effect.flatMap(Transcript.Service, (s) => s.get(S, messageId))

const texts = (p: T.MessagePage) =>
  p.data.map((m) => m.parts.map((part) => ("text" in part ? part.text : part.type)).join())

describe("Transcript", () => {
  it.effect(
    "lists the newest first, next the older ones, previous the last message again and what was written since, and nothing when nothing was",
    () =>
      Effect.gen(function* () {
        files.set(FILE, "one\n")
        state.conversation = "c1"
        state.harness = "fake"

        const only = yield* list()
        assert.deepStrictEqual(only.cursor, { previous: "newer:c1:0@7.4" })
        reads.length = 0
        const { previous } = only.cursor
        assert.deepStrictEqual(yield* list({ cursor: previous }), { data: [], cursor: { previous } })
        assert.deepStrictEqual(reads, [], "the record is not read")

        files.set(FILE, "one\nthink why\nthree\npart")

        const first = yield* list()
        assert.deepStrictEqual(texts(first), ["three", ""])
        assert.strictEqual(first.data[1]!.parts[0]!.type, "reasoning")
        assert.deepStrictEqual(first.cursor, { previous: "newer:c1:14@7.24", next: "older:c1:4" })

        const older = yield* list({ cursor: first.cursor.next })
        assert.deepStrictEqual(texts(older), ["one"])
        assert.deepStrictEqual(older.cursor, {})

        files.set(FILE, "one\nthink why\nthree\nfour\nfive\n")
        reads.length = 0
        const newer = yield* list({ cursor: first.cursor.previous, limit: 3 })
        assert.deepStrictEqual(reads, ["c1:14", "c1:20", "c1:25"], "from the last message on, not the whole file")
        assert.deepStrictEqual(texts(newer), ["five", "four", "three"])
        assert.deepStrictEqual(newer.cursor, { previous: "newer:c1:25@7.30" })

        assert.deepStrictEqual(yield* list({ cursor: first.cursor.previous }), newer, "a small limit is no refusal")
        files.set(FILE, `one\nthink why\nthree\n${"more\n".repeat(50)}`)
        const tooMany = yield* Effect.flip(list({ cursor: first.cursor.previous }))
        assert.strictEqual(tooMany._tag, "InvalidCursor", "more than a page changed")
        assert.strictEqual((yield* Effect.flip(list({ cursor: "nonsense" })))._tag, "InvalidCursor")
      }).pipe(Effect.provide(transcript)),
  )

  it.effect("a cursor of the conversation before another one began is no longer one", () =>
    Effect.gen(function* () {
      files.set(FILE, "old\n")
      files.set("/home/u/t//work/c2.jsonl", "new one\nnew two\nnew three\n")
      state.conversation = "c1"
      state.harness = "fake"
      const before = yield* list()
      state.conversation = "c2"

      assert.strictEqual((yield* Effect.flip(list({ cursor: before.cursor.previous })))._tag, "InvalidCursor")
      assert.deepStrictEqual(texts(yield* list()), ["new three", "new two"])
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
        assert.deepStrictEqual(texts(yield* list()), ["before"])
        state.conversation = "c2"
        assert.deepStrictEqual(texts(yield* list()), ["after"])
      }).pipe(Effect.ensuring(Effect.sync(() => (state.configDir = undefined))), Effect.provide(transcript)),
  )

  it.effect("a message is read from its own line on; an edit's path is relative to the session's directory", () =>
    Effect.gen(function* () {
      files.set(FILE, "one\nedit /work/src/a.ts\nthree\n")
      state.conversation = "c1"
      state.harness = "fake"

      const edit = {
        type: "data-vibest-edit" as const,
        data: { toolCallId: "c1:4", path: "src/a.ts", added: 1, removed: 0 },
      }

      const listed = yield* list()
      assert.deepStrictEqual(listed.data[1]!.parts, [edit])
      assert.deepStrictEqual(yield* get("c1:4"), listed.data[1])
      assert.strictEqual((yield* Effect.flip(get("c1:999")))._tag, "MessageNotFound")
      assert.strictEqual((yield* Effect.flip(get("c2:4")))._tag, "MessageNotFound")
    }).pipe(Effect.provide(transcript)),
  )

  it.effect("a list says a picture's size, and only its message reads the picture; one that is gone has none", () =>
    Effect.gen(function* () {
      files.set(FILE, "picture /leaf.png\npicture /gone.png\n")
      state.conversation = "c1"
      state.harness = "fake"
      const leaf = (url: string) => T.file("c1:0", { mediaType: "image/png", url, size: 2 })

      const listed = yield* list()
      assert.deepStrictEqual(listed.data[1]!.parts, [leaf("")])
      assert.deepStrictEqual((yield* get("c1:0")).parts, [leaf("data:image/png;base64,aGk=")])
      assert.deepStrictEqual(yield* get("c1:18"), listed.data[0])
    }).pipe(Effect.provide(transcript)),
  )

  it.effect("no record yet is an empty list; a harness without a reader says so in a notice", () =>
    Effect.gen(function* () {
      files.clear()
      state.conversation = "c1"
      state.harness = "fake"
      assert.deepStrictEqual(yield* list(), { data: [], cursor: {} })

      state.harness = "other"
      const unsupported = yield* list()
      assert.deepStrictEqual(unsupported.data[0]!.parts, [
        T.notice("unsupported", "Vibest cannot read other transcripts yet"),
      ])
    }).pipe(Effect.provide(transcript)),
  )

  it.effect("counts user messages across the full conversation and returns undefined when it cannot be read", () =>
    Effect.gen(function* () {
      const { userMessageCount } = yield* Transcript.Service
      state.conversation = "c1"
      state.harness = "fake"

      files.set(FILE, "one\nthink why\nedit /work/src/a.ts\n")
      assert.strictEqual(yield* userMessageCount(S), 1)

      files.set(FILE, "one\nthink why\ntwo\n")
      assert.strictEqual(yield* userMessageCount(S), 2)

      files.set(FILE, "one\nbad line\n")
      assert.isUndefined(yield* userMessageCount(S))

      files.set(FILE, "think only\n")
      assert.isUndefined(yield* userMessageCount(S))

      files.clear()
      assert.isUndefined(yield* userMessageCount(S))

      state.harness = "other"
      assert.isUndefined(yield* userMessageCount(S))
    }).pipe(Effect.provide(transcript)),
  )

  it.effect(
    "who listens to a session hears each change of its messages once; the record is not looked at otherwise",
    () =>
      Effect.gen(function* () {
        files.set(FILE, "one\n")
        state.conversation = "c1"
        state.harness = "fake"
        const { watch } = yield* Transcript.Service
        const told: Array<string> = []

        const heard = Effect.fnUntraced(function* (wait: "1 millis" | "20 millis" | "3 seconds" = "3 seconds") {
          yield* TestClock.adjust(wait)

          return told.splice(0)
        })

        const listener = yield* watch(S).pipe(
          Stream.runForEach(({ type }) => Effect.sync(() => told.push(type))),
          Effect.forkChild,
        )

        assert.deepStrictEqual(yield* heard("1 millis"), ["session.message.updated"], "the stream opens")
        assert.deepStrictEqual(yield* heard(), [], "nothing changed")
        files.set(FILE, "one\ntwo\n")
        assert.lengthOf(yield* heard(), 1, "the record")
        state.own++
        assert.lengthOf(yield* heard(), 1, "the end of a turn")

        files.set(FILE, "one\ntwo\n2b\n")
        state.tell("c1.jsonl")
        assert.lengthOf(yield* heard("20 millis"), 1, "the record, at once when its folder says so")
        state.looks = 0
        state.tell("c2.jsonl")
        yield* heard("20 millis")
        assert.strictEqual(state.looks, 0, "another record in the same folder")

        files.set("/home/u/t//work/c2.jsonl", "new\n")
        state.conversation = "c2"
        assert.lengthOf(yield* heard(), 1, "a new conversation")
        assert.strictEqual(state.watches, 1, "the old record is no longer watched")
        files.set("/home/u/t//work/c2.jsonl", "new\nnewer\n")
        state.tell("c2.jsonl")
        assert.lengthOf(yield* heard("20 millis"), 1, "the new record, at once when its folder says so")

        yield* Fiber.interrupt(listener)
        assert.strictEqual(state.watches, 0)
        state.looks = 0
        files.set("/home/u/t//work/c2.jsonl", "new\nnewer\nnewest\n")
        assert.deepStrictEqual(yield* heard(), [], "nobody listens")
        assert.strictEqual(state.looks, 0)
      }).pipe(Effect.provide(transcript)),
  )
})
